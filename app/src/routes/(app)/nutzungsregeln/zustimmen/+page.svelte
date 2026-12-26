<script lang="ts">
	import LegalText from '$lib/components/LegalText.svelte';
	import { page } from '$app/state';
	let { data } = $props();
</script>

<svelte:head><title>Nutzungsregeln zustimmen – Kinder Deutschlands</title></svelte:head>
<div class="container page narrow">
	<h1>{data.again ? 'Unsere Nutzungsregeln haben sich geändert' : 'Kurz zustimmen, dann geht es weiter'}</h1>
	<p>Damit sich hier alle wohlfühlen, gibt es {data.again ? 'eine neue Fassung der' : 'jetzt'} Nutzungsregeln. Bitte lies sie und stimme einmal zu.</p>
	{#if !data.checkedAt}<p class="draft" role="note">Entwurf – dieser Text wird vor dem offiziellen Start noch rechtlich geprüft.</p>{/if}
	<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
	<div class="text" role="region" aria-label="Nutzungsregeln" tabindex="0"><LegalText blocks={data.blocks} /></div>
	<form method="POST" action={page.url.search}><button class="btn signal" type="submit">Ich stimme zu</button></form>
	<p class="muted small">Nicht einverstanden? Unter <a href="/profil/konto">Mein Konto</a> kannst du deine Daten herunterladen oder dein Konto löschen. <a href="/datenschutz">Datenschutz</a></p>
</div>

<style>
	.narrow {
		max-width: 46rem;
		display: grid;
		gap: var(--sp-4);
	}
	.text {
		max-height: 55vh;
		overflow: auto;
		padding: 0 var(--sp-4) var(--sp-3);
		background: var(--surface);
		border-radius: var(--radius-m);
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
