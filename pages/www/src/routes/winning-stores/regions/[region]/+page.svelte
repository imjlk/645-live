<script lang="ts">
import { JsonLd, MetaTags } from "svelte-meta-tags";
import { resolve } from "$app/paths";
import {
	absoluteUrl,
	createBreadcrumbSchema,
	getGenericOgImage,
} from "$lib/seo/index.js";
import { storeUrl } from "$lib/stores/regions";
import type { PageData } from "./$types";

let { data }: { data: PageData } = $props();
const area = $derived(data.selected);
const nationwide = $derived(area.slug === "all");
const title = $derived(
	`${area.name} 로또 1등·2등 당첨 판매점 통계 · 최근 10회와 50회`,
);
const description = $derived(
	`${data.through}회 기준 ${area.name}에서 최근 10회 중 자료가 등록된 ${area.ten.known}회의 당첨 판매 내역은 1등 ${area.ten.first}건, 2등 ${area.ten.second}건입니다. 회차별 판매점과 주소를 확인하세요.`,
);
const path = $derived(`/winning-stores/regions/${area.slug}`);
const canonical = $derived(absoluteUrl(path));
const image = $derived(
	getGenericOgImage({
		title,
		description: `${data.through}회 기준 · 지역별 당첨 판매 내역`,
		layout: "minimal",
		theme: "dark",
	}),
);
</script>

<MetaTags {title} titleTemplate="%s | 645.live" {description} {canonical}
	openGraph={{type:"website",url:canonical,title,description,siteName:"645.live",images:[image]}} />
<JsonLd schema={createBreadcrumbSchema([{name:"홈",path:"/"},{name:"당첨 판매점",path:"/winning-stores"},{name:title,path}])} />

<div class="content-page region-detail">
	<nav aria-label="현재 위치"><a href={resolve("/winning-stores")}>당첨 판매점</a> / 지역별 통계</nav>
	<header class="page-header">
		<div><h1>{area.name} 당첨 판매점</h1><p>제{data.through}회까지 등록된 1등·2등 판매 내역이에요.</p></div>
		<a class="btn btn-primary" href={resolve(storeUrl(data.through,area.slug))}>이번 회차 판매점 보기</a>
	</header>
	<section aria-label="기간별 집계">
		{#each [{size:10,stat:area.ten},{size:50,stat:area.fifty}] as item (item.size)}
			<div class="summary">
				<h2>최근 {item.size}회</h2>
				<span>1등 <strong>{item.stat.first.toLocaleString("ko-KR")}건</strong></span>
				<span>2등 <strong>{item.stat.second.toLocaleString("ko-KR")}건</strong></span>
			</div>
			{#if item.stat.known < item.size}<p>자료가 있는 {item.stat.known}개 회차만 합산했어요.</p>{/if}
		{/each}
		<p>같은 판매점의 여러 당첨 내역을 각각 셉니다. {nationwide ? "전국 합계에는 인터넷과 지역 미확인 건도 포함돼요." : "인터넷과 지역 미확인 건은 제외했어요."} 과거 기록이 다음 추첨 확률을 높이지는 않아요.</p>
	</section>

	<div class="columns">
		<section>
			<h2>회차별 당첨 판매 내역</h2>
			<p>회차를 누르면 판매점 이름과 주소가 열려요.</p>
			<table>
				<caption class="sr-only">{area.name} 회차별 판매 내역</caption>
				<thead><tr><th>회차</th><th>1등</th><th>2등</th></tr></thead>
				<tbody>{#each area.rounds as row (row.round)}
					<tr><th scope="row"><a href={resolve(storeUrl(row.round,area.slug))}>{row.round}회 →</a></th>
						{#if row.known}<td>{row.first}건</td><td>{row.second}건</td>{:else}<td colspan="2">자료 대기 중</td>{/if}
					</tr>
				{/each}</tbody>
			</table>
		</section>
		<section>
			<h2>지역별 비교</h2>
			<p>최근 50회 기준입니다. {#if !nationwide}<a href={resolve("/winning-stores/regions/[region]",{region:"all"})}>전국 통계 보기</a>{/if}</p>
			<table>
				<caption class="sr-only">지역별 50회 당첨 판매 내역</caption>
				<thead><tr><th>지역</th><th>1등</th><th>2등</th></tr></thead>
				<tbody>{#each data.comparison as row (row.slug)}
					<tr class:selected={row.slug===area.slug}><th scope="row">
						{#if row.slug==="online" || row.slug==="other"}{row.name}
						{:else}<a href={resolve("/winning-stores/regions/[region]",{region:row.slug})} aria-current={row.slug===area.slug?"page":undefined}>{row.name} →</a>{/if}
					</th><td>{row.fifty.first}건</td><td>{row.fifty.second}건</td></tr>
				{/each}</tbody>
			</table>
		</section>
	</div>
</div>
<style>
	nav,section p { font-size:.88rem; color:var(--text-muted); line-height:1.65; }
	nav a,section a { color:var(--color-primary); font-weight:650; }
	.summary { display:grid; grid-template-columns:1.05fr 1fr 1fr; align-items:baseline; padding-block:1rem; border-bottom:1px solid var(--color-base-300); }
	.summary span { text-align:right; font-size:.875rem; }
	strong { display:inline-block; font-size:clamp(1rem,3vw,1.35rem); }
	h2 { font-size:var(--section-title-size); font-weight:740; letter-spacing:-.02em; }
	p { margin-top:.675rem; word-break:keep-all; }
	.columns { display:grid; gap:2.5rem; margin-top:var(--section-space); }
	table { width:100%; border-collapse:collapse; font-size:.93rem; margin-top:.75rem; font-variant-numeric:tabular-nums; }
	th,td { padding:.6rem .5rem; height:3.1rem; text-align:right; border-bottom:1px solid var(--color-base-300); }
	th:first-child { text-align:left; }
	tbody th { padding-block:0; }
	tbody a { display:inline-flex; min-height:44px; align-items:center; }
	.selected { background:var(--color-base-200); }
	@media(min-width:48rem){ .columns { grid-template-columns:1fr 1fr; } }
</style>
