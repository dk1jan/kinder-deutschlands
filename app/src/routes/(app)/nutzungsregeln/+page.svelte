<script lang="ts">
	import LegalText from '$lib/components/LegalText.svelte';
	let { data } = $props();
</script>

<svelte:head><title>Nutzungsregeln – Kinder Deutschlands</title></svelte:head>
<div class="container page narrow">
	<h1>Nutzungsregeln</h1>
	{#if !data.checkedAt}<p class="draft" role="note">Entwurf – dieser Text wird vor dem offiziellen Start noch rechtlich geprüft.</p>{/if}
	<LegalText blocks={data.blocks} />
	<p class="muted small">Fassung vom {new Date(data.version).toLocaleDateString('de-DE', { timeZone: 'UTC' })}. Siehe auch <a href="/datenschutz">Datenschutz</a> und <a href="/impressum">Impressum</a>.</p>
</div>

<style>
	.narrow {
		max-width: 46rem;
	}
	.draft {
		padding: var(--sp-3) var(--sp-4);
		border-left: 5px solid var(--yellow);
		background: var(--surface);
		border-radius: var(--radius-s);
		font-weight: 650;
	}
	.small {
		font-size: var(--fs-s);
	}
</style>
