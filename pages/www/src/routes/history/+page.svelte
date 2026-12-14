<script lang="ts">
import { JsonLd, MetaTags } from "svelte-meta-tags";
import { goto } from "$app/navigation";
import { resolve } from "$app/paths";
import ActivityInsights from "$lib/activity/ActivityInsights.svelte";
import AdSlot from "$lib/components/ads/AdSlot.svelte";
import SimpleBall from "$lib/components/SimpleBall.svelte";
import GeneratorEntry from "$lib/generator/GeneratorEntry.svelte";
import {
	absoluteUrl,
	createBreadcrumbSchema,
	createCollectionPageSchema,
	getGenericOgImage,
} from "$lib/seo/index.js";
import type { PageData } from "./$types";

let { data }: { data: PageData } = $props();
let navigating = $state(false);
const winningNumbers = $derived(
	data.lottoNumbers
		? [
				data.lottoNumbers.drwtNo1,
				data.lottoNumbers.drwtNo2,
				data.lottoNumbers.drwtNo3,
				data.lottoNumbers.drwtNo4,
				data.lottoNumbers.drwtNo5,
				data.lottoNumbers.drwtNo6,
			]
		: [],
);

async function selectRound(round: number) {
	navigating = true;
	try {
		await goto(resolve(`/history?round=${round}`));
	} finally {
		navigating = false;
	}
}

function formatDate(value: string): string {
	const date = new Date(value);
	return Number.isNaN(date.getTime())
		? value
		: date.toLocaleDateString("ko-KR", {
				year: "numeric",
				month: "long",
				day: "numeric",
			});
}

const canonicalUrl = absoluteUrl("/history");
const pageTitle = "로또 회차별 당첨 결과와 생성·스캔 통계";
const pageDescription =
	"로또 6/45 최신 발표 회차부터 지난 당첨번호와 보너스 번호, 추첨일, 1등 당첨금과 당첨자 수를 확인하세요. 회차를 선택해 645.live에 모인 생성 번호와 QR 스캔 번호의 순위·분포를 비교하고 해당 회차 당첨 판매점으로 이동할 수 있습니다.";
const ogImage = getGenericOgImage({
	title: pageTitle,
	description: "회차별 당첨번호·1등 당첨금·생성·스캔 분석",
	layout: "blog",
	theme: "dark",
});
</script>

<MetaTags title={pageTitle} titleTemplate="%s | 645.live" description={pageDescription} canonical={canonicalUrl}
	openGraph={{ type: "website", url: canonicalUrl, title: pageTitle, description: pageDescription, siteName: "645.live", images: [ogImage] }}
	twitter={{ cardType: "summary_large_image", title: pageTitle, description: pageDescription, image: ogImage.url, imageAlt: ogImage.alt }} />
<JsonLd schema={createCollectionPageSchema({ path: "/history", name: pageTitle, description: pageDescription })} />
<JsonLd schema={createBreadcrumbSchema([{ name: "홈", path: "/" }, { name: "당첨 결과", path: "/history" }])} />

<div class="content-page history-page">
	<header class="page-header">
		<div><h1>회차별 당첨 결과</h1><p>발표된 당첨번호와 1등 당첨금을 확인하세요.</p></div>
		<a href={resolve("/qr-scan")} class="btn btn-primary">내 용지 QR 확인</a>
	</header>
	{#if data.error}
		<div class="alert alert-error" role="alert">{data.error}</div>
	{:else}
		<div class="round-controls">
			<label for="history-round">회차 선택</label>
			<select id="history-round" class="select" value={data.targetRound} disabled={navigating}
				onchange={(event) => selectRound(Number(event.currentTarget.value))}>
				{#each data.availableRounds as round (round)}<option value={round}>{round}회{round === data.latestRound ? " · 최신 발표" : ""}</option>{/each}
			</select>
			<div class="join">
				<button class="btn join-item" disabled={navigating || !data.targetRound || data.targetRound <= 1} onclick={() => selectRound((data.targetRound ?? 2) - 1)} aria-label="이전 회차">←</button>
				<button class="btn join-item" disabled={navigating || !data.targetRound || data.targetRound >= (data.latestRound ?? 0)} onclick={() => selectRound((data.targetRound ?? 0) + 1)} aria-label="다음 회차">→</button>
			</div>
		</div>
		<section class="draw-result" aria-busy={navigating} aria-labelledby="draw-heading">
			<div class="section-heading"><h2 id="draw-heading">제{data.targetRound}회 당첨번호</h2>{#if data.lottoNumbers}<p>{formatDate(data.lottoNumbers.drwNoDate)} 추첨</p>{/if}</div>
			{#if data.lottoNumbers}
				<div class="draw-balls" aria-label="당첨번호와 보너스 번호">
					<div class="main-balls">{#each winningNumbers as number (number)}<SimpleBall {number} size="md" />{/each}</div>
					<div class="bonus-ball"><span>보너스</span><SimpleBall number={data.lottoNumbers.bnusNo} isBonus size="md" /></div>
				</div>
				<dl class="prize-summary">
					<div><dt>1등 1게임당 당첨금</dt><dd class="prize">{data.lottoNumbers.firstWinamnt.toLocaleString()}<span>원</span></dd></div>
					<div><dt>1등 당첨 게임</dt><dd>{data.lottoNumbers.firstPrzwnerCo.toLocaleString()}<span>게임</span></dd></div>
					<div><dt>총 판매금액</dt><dd class="sales">{data.lottoNumbers.totSellamnt.toLocaleString()}<span>원</span></dd></div>
				</dl>
				<a href={resolve(`/winning-stores?round=${data.targetRound}`)} class="text-link">{data.targetRound}회 당첨 판매점 보기 <span aria-hidden="true">→</span></a>
				<GeneratorEntry entry="history_result" />
			{:else}<p class="empty-state">이 회차의 당첨 결과를 불러오지 못했어요. 다른 회차를 선택하거나 잠시 후 다시 확인해주세요.</p>{/if}
		</section>
		{#if data.lottoNumbers}<AdSlot placement="history-inline" format="horizontal" />{/if}
		<section class="scan-section" aria-labelledby="activity-heading">
			<div class="section-heading"><h2 id="activity-heading">이 회차의 생성·스캔 번호 분석</h2><p>두 출처의 번호 분포를 따로 보고 비교할 수 있습니다.</p></div>
			{#key data.targetRound}<ActivityInsights source="scanned" round={data.targetRound ?? undefined} initial={data.activity} fixedRound />{/key}
		</section>
	{/if}
</div>

<style>
.page-header { display: flex; align-items: flex-start; justify-content: space-between; flex-wrap: wrap; gap: 1rem; }
.page-header > div { min-width: 0; flex: 1 1 20rem; }
.history-page .btn, .round-controls .select { min-height: 2.75rem; }
.section-heading p { margin-top: .4rem; font-size: .8rem; line-height: 1.7; color: color-mix(in oklch, var(--color-base-content) 65%, transparent); }
.round-controls { display: flex; align-items: center; flex-wrap: wrap; gap: .75rem; padding-bottom: var(--page-header-space); }
.round-controls label { flex-basis: 100%; font-size: .875rem; font-weight: 600; }
.round-controls .select { width: auto; min-width: 10rem; flex: 1; max-width: 20rem; }
.draw-result { padding: 1.5rem 0 2rem; border-block: 1px solid var(--color-base-300); }
.draw-balls { display: flex; flex-wrap: wrap; gap: 1rem 1.5rem; align-items: center; margin: 1.5rem 0 2rem; }
.main-balls { display: flex; gap: clamp(.35rem, 1.2vw, .85rem); }
.bonus-ball { display: flex; gap: .65rem; align-items: center; }
.bonus-ball > span { color: color-mix(in oklch, var(--color-base-content) 65%, transparent); font-size: .75rem; }
.prize-summary { display: grid; gap: 1.25rem; grid-template-columns: repeat(2, minmax(0, 1fr)); margin: 0 0 1.5rem; }
.prize-summary > div { min-width: 0; }
.prize-summary > div:first-child { grid-column: 1 / -1; }
dt { font-size: .8rem; color: color-mix(in oklch, var(--color-base-content) 65%, transparent); margin-bottom: .4rem; }
dd { margin: 0; font-size: 1.5rem; font-weight: 700; font-variant-numeric: tabular-nums; letter-spacing: -.04em; }
dd.prize { font-size: clamp(1.75rem, 4vw, 2.75rem); }
dd.sales { font-size: clamp(.95rem, 2vw, 1.5rem); overflow-wrap: anywhere; }
dd > span { font-size: .8rem; font-weight: 500; margin-left: .25rem; letter-spacing: 0; }
.text-link { display: inline-flex; gap: 1rem; align-items: center; min-height: 44px; font-size: .875rem; font-weight: 650; color: var(--color-primary); }
.text-link:hover { text-decoration: underline; text-underline-offset: 4px; }
.scan-section { padding-top: var(--section-space); }
.empty-state { color: color-mix(in oklch, var(--color-base-content) 65%, transparent); font-size: .875rem; line-height: 1.7; }
.empty-state { padding: 1.5rem 0; }
@media(max-width: 639px) { .draw-balls { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); width: min(100%, 25rem); gap: clamp(.25rem, 1vw, .5rem); align-items: end; } .main-balls { display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); grid-column: span 6; gap: inherit; } .draw-balls :global(.simple-ball.md) { width: 100%; height: auto; aspect-ratio: 1; } .bonus-ball { flex-direction: column; gap: .35rem; } }
@media(min-width: 480px) { .round-controls label { flex-basis: auto; } }
@media(min-width: 640px) { .prize-summary { grid-template-columns: minmax(0, 1.2fr) minmax(0, .65fr) minmax(0, 1fr); } .prize-summary > div:first-child { grid-column: auto; } }
</style>
