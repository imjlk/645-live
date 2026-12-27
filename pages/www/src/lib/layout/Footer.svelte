<script lang="ts">
import { resolve } from "$app/paths";
import { page } from "$app/state";
import {
	MINIAPP_NAME,
	MINIAPP_SHARE_URL,
	observeMiniappEntry,
	recordMiniappEntry,
} from "$lib/utils/miniapp-entry";

const links = [
	["/about", "서비스 소개"],
	["/data-sources", "데이터 출처"],
	["/editorial-policy", "편집 원칙"],
	["/guide", "이용 가이드"],
	["/docs", "API·연동 문서"],
	["/status", "서비스 상태"],
	["/contact", "문의"],
	["/privacy", "개인정보 처리방침"],
	["/terms-of-service", "이용약관"],
] as const;
</script>
<footer class="site-footer">
 <div class="footer-inner">
  {#if page.route.id !== "/winning-stores" || !page.data.showMiniapp}
  <div class="footer-miniapp" {@attach (element) => observeMiniappEntry(element, "footer")}>
   <p><strong>{MINIAPP_NAME}</strong>를 토스 미니앱으로 만나보세요.</p>
   <a href={MINIAPP_SHARE_URL} aria-label="토스에서 645 번호 생성기 사용하기" data-sveltekit-reload rel="external" onclick={() => recordMiniappEntry("miniapp_entry_clicked", "footer", "launch")}>
    <!-- Official badge: unmodified first artboard, exported at 4× from the marketing guide's Illustrator template. -->
    <img src="/assets/marketing/toss-miniapp-badge-black.png" width="125" height="40" alt="토스 미니앱으로 설치 없이 바로 사용 가능" loading="lazy" />
   </a>
  </div>
  {/if}
  <div><a class="footer-brand" href={resolve("/")}>645.live</a><p>공식 추첨 결과와 이용자 스캔을 구분하는 로또 정보 서비스</p><small>© {new Date().getFullYear()} 645.live</small></div>
  <nav aria-label="서비스 안내">{#each links as [href, label] (href)}<a href={resolve(href)}>{label}</a>{/each}</nav>
 </div>
</footer>
<style>
 .site-footer { border-top: 1px solid var(--color-base-300); margin-top: 1.5rem; background: var(--color-base-200); }
 .footer-inner { max-width: var(--page-max-width); margin-inline: auto; padding: 2rem var(--page-gutter); display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 2rem; }
 .footer-brand { font-weight: 800; font-size: 1.25rem; letter-spacing: -0.05em; }
 p { margin-block: 0.6rem; color: var(--text-muted); font-size: 0.8125rem; line-height: 1.7; }
 small { color: var(--text-muted); font-size: 0.75rem; }
 nav { display: flex; flex-wrap: wrap; align-content: start; justify-content: end; gap: 0.25rem 1.25rem; }
 nav a { color: var(--text-muted); font-size: 0.8125rem; display: inline-flex; align-items: center; min-height: 44px; padding-block: 0.5rem; }
 nav a:hover { text-decoration: underline; }
 .footer-miniapp { grid-column: 1 / -1; display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: .5rem 1rem; padding-bottom: 1rem; border-bottom: 1px solid var(--color-base-300); }
 .footer-miniapp p { margin: 0; }
 .footer-miniapp strong { font-weight: 600; color: var(--color-base-content); }
 .footer-miniapp a { display: inline-flex; align-items: center; min-height: 44px; }
 .footer-miniapp img { display: block; width: 125px; height: auto; }
 @media (max-width: 767px) { .footer-inner { grid-template-columns: 1fr; gap: 1rem; } nav { justify-content: start; } }
</style>
