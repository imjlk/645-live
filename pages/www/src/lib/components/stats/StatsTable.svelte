<script lang="ts" generics="Row extends object">
interface TableColumn {
	key: string;
	title: string;
	class?: string;
	sticky?: boolean;
	minWidth?: string;
	render?: (value: string, row: Row) => string;
}

interface StatsTableProps {
	columns: TableColumn[];
	data: Row[];
	zebra?: boolean;
	title?: string;
}

let { columns, data, zebra = true, title }: StatsTableProps = $props();

let viewportWidth = $state(0);
let tableWidth = $state(0);
const overflow = $derived(viewportWidth > 0 && tableWidth > viewportWidth + 1);

function getCellValue(row: Row, key: string): unknown {
	return (row as Record<string, unknown>)[key];
}

function getRenderValue(row: Row, key: string): string {
	const value = getCellValue(row, key);
	return value === null || value === undefined ? "" : String(value);
}
</script>

<section class="stats-table-shell">
  {#if title}
    <div class="stats-table-shell__head">
      <h2 class="stats-table-shell__title">{title}</h2>
      {#if overflow}<span class="scroll-help">좌우로 밀어 더 보기 ↔</span>{/if}
    </div>
  {/if}

  <!-- svelte-ignore a11y_no_noninteractive_tabindex (Keyboard users need an arrow-key scroll target only when the table overflows.) -->
  <div class="stats-table-shell__scroll" bind:clientWidth={viewportWidth} role="region" aria-label={title ?? "통계 표"} tabindex={overflow ? 0 : undefined}>
    <table bind:offsetWidth={tableWidth} class="table w-full {zebra ? 'table-zebra' : ''}">
      {#if title}<caption class="sr-only">{title}</caption>{/if}
      <thead>
        <tr>
          {#each columns as column (column.key)}
            <th
              scope="col"
              class="text-xs sm:text-sm {column.class || ''} {column.sticky ? 'sticky left-0 bg-base-100 z-10' : ''}"
              style={column.minWidth ? `min-width: ${column.minWidth}` : ''}
            >
              {column.title}
            </th>
          {/each}
        </tr>
      </thead>
      <tbody>
        {#each data as row, index (`row-${index}`)}
          <tr>
            {#each columns as column (`${column.key}-${index}`)}
              <td
                class="text-xs sm:text-sm {column.class || ''} {column.sticky ? 'sticky left-0 bg-base-100 z-10' : ''}"
              >
                {#if column.render}
                  {@html column.render(getRenderValue(row, column.key), row)}
                {:else}
                  {getCellValue(row, column.key)}
                {/if}
              </td>
            {/each}
          </tr>
        {/each}
      </tbody>
    </table>
  </div>
</section>

<style>
  .stats-table-shell { min-width: 0; background: var(--color-base-100); }
  .stats-table-shell__head { display:flex; align-items:baseline; justify-content:space-between; flex-wrap:wrap; gap:.35rem 1rem; margin-bottom:.85rem; }
  .stats-table-shell__title { font-size: var(--section-title-size); line-height: 1.4; font-weight: 750; letter-spacing: -0.02em; color: var(--color-base-content); }
  .stats-table-shell__scroll { min-width: 0; max-width: 100%; overflow-x: auto; overscroll-behavior-inline:contain; isolation:isolate; border-block: 1px solid var(--color-base-300); }
  .stats-table-shell :global(thead th) { background: var(--color-base-200); color: color-mix(in oklab, var(--color-base-content) 78%, transparent); font-weight: 650; }
  .stats-table-shell :global(tbody td) { vertical-align: middle; }
  .scroll-help { color:var(--text-muted); font-size:.8125rem; }
  .stats-table-shell { margin-block:var(--section-space); }
  .stats-table-shell :global(thead th) { white-space:nowrap; }
  .stats-table-shell :global(.sticky) { box-shadow:1px 0 var(--color-base-300); background:var(--color-base-100); }
  .stats-table-shell :global(thead th.sticky),
  .stats-table-shell :global(.table-zebra tbody tr:nth-child(even) .sticky) { background:var(--color-base-200); }
  .stats-table-shell :global(.sticky a) { min-width:44px; min-height:44px; }
  @media(max-width:767px) {
    .stats-table-shell__scroll :global(.table tr > *) { padding:.65rem .6rem; }
  }
</style>
