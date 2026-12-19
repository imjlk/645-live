<script lang="ts">
import { resolve } from "$app/paths";
import { trackEvent } from "$lib/utils/analytics";
import { observeEntry } from "$lib/utils/observe-entry";
import { entryExposure } from "./measurement";
import type { NumberEntry } from "./number-entry";

let { number }: { number: number } = $props();
const actions = [
	"stats_include",
	"stats_exclude",
] as const satisfies readonly NumberEntry[];
</script>

<div class="number-actions">
	{#each actions as action (action)}
		{@const include = action === "stats_include"}
		{@const exposure = entryExposure(trackEvent, action)}
		<a
			class="btn"
			class:btn-primary={include}
			class:btn-outline={!include}
			href={resolve(`/generator?from=${action}&pick=${number}`)}
			{@attach (element) => observeEntry(element, exposure.view)}
			onclick={() => exposure.click()}
			onauxclick={(event) => { if (event.button === 1) exposure.click(); }}
		>
			{number}번 {include ? "포함" : "제외"}해서 만들기
		</a>
	{/each}
</div>

<style>
	.number-actions { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(100%, 9rem),1fr)); gap:.625rem; max-width:32rem; }
	.number-actions a { height:auto; min-height:3rem; padding:.75rem .375rem; font-size:.9rem; line-height:1.4; word-break:keep-all; white-space:normal; }
</style>
