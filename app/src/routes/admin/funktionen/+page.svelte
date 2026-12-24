<script lang="ts">
	import Notice from '$lib/components/Notice.svelte';
	import { FEATURES } from '$lib/features';
	let { data, form } = $props();
	const opts = [['an', 'An'], ['team', 'Nur Team'], ['aus', 'Aus']];
	const n = $derived(FEATURES.filter((f) => data.states[f.key] === 'an').length);
</script>

<svelte:head><title>Funktionen – Verwaltung</title></svelte:head>
<h1>Funktionen</h1>
<p class="muted">Schalte Bereiche einzeln frei. Ausgeblendet heißt nur unsichtbar: Alle Daten bleiben erhalten. „Nur Team“ sehen Personen mit Zugang zur Verwaltung.</p>
{#if form?.ok}<Notice kind="ok">Gespeichert. Die Änderung gilt sofort.</Notice>{/if}
<section class="always"><strong>Immer an (Release 1)</strong><p>Karte und Orte, Was machen wir heute?, Familien-ID und Kontakte, Chat, Treffen per QR, Community, Wetter und Warnungen, Lebenslagen-Kompass</p></section>
<form method="POST">
	{#each [2, 3] as step}
		<h2>{step === 2 ? 'Schritt 2: wenn Mitglieder da sind' : 'Schritt 3: später'}</h2>
		<ul role="list">
			{#each FEATURES.filter((f) => f.step === step) as f (f.key)}
				<li>
					<div><strong>{f.label}</strong><small>{f.text}</small></div>
					<div class="seg" role="radiogroup" aria-label={f.label}>
						{#each opts as [v, l]}
							<label><input type="radio" name={f.key} value={v} checked={data.states[f.key] === v} /><span>{l}</span></label>
						{/each}
					</div>
				</li>
			{/each}
		</ul>
	{/each}
	<div class="save"><button class="btn" type="submit">Speichern</button><span class="muted">{n} von {FEATURES.length} für alle an</span></div>
</form>

<style>
	.always { background: var(--surface-2); border-radius: var(--radius-m); padding: var(--sp-4); margin-top: var(--sp-4); }
	.always p { margin: var(--sp-1) 0 0; }
	ul { list-style: none; margin: 0; padding: 0; background: var(--surface); border-radius: var(--radius-m); box-shadow: var(--shadow); }
	li { display: flex; flex-wrap: wrap; gap: var(--sp-3); align-items: center; justify-content: space-between; padding: var(--sp-3) var(--sp-4); }
	li + li { border-top: 1px solid var(--line); }
	li small { display: block; color: var(--ink-2); }
	.seg { display: inline-flex; background: var(--surface-2); border-radius: 999px; padding: 3px; }
	.seg label { position: relative; cursor: pointer; }
	.seg input { position: absolute; opacity: 0; inset: 0; margin: 0; }
	.seg span { display: grid; place-items: center; min-height: 40px; padding: 0 var(--sp-3); border-radius: 999px; font-weight: 600; font-size: var(--fs-s); color: var(--ink-2); white-space: nowrap; }
	.seg input:checked + span { background: var(--ink); color: var(--paper); }
	.seg input:focus-visible + span { outline: 3px solid var(--focus); outline-offset: 2px; }
	.save { display: flex; gap: var(--sp-4); align-items: center; margin-top: var(--sp-5); }
</style>
