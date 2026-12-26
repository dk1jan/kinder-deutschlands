<script lang="ts">
	import Notice from '$lib/components/Notice.svelte';
	let { data, form } = $props();
	const o = $derived(data.o);
	const fmt = (d: string) => new Date(d).toLocaleString('de-DE', { timeZone: 'Europe/Berlin', dateStyle: 'medium', timeStyle: 'short' });
</script>

<svelte:head><title>Sicherung – Verwaltung</title></svelte:head>

<h1>Sicherung</h1>
{#if form && 'error' in form}<Notice kind="error">{form.error}</Notice>{/if}
{#if form && 'warn' in form}<Notice kind="warn">{form.warn}</Notice>{/if}
{#if form && 'ok' in form}<Notice kind="ok">{form.ok}</Notice>{/if}

<section class="card" aria-labelledby="stand">
	<h2 id="stand">Stand</h2>
	<dl>
		<dt>Auf dem Server</dt>
		<dd>{data.local.detail}</dd>
		<dt>Zweiter Ort</dt>
		<dd>
			{#if o.running}Übertragung läuft gerade
			{:else if !o.configured}Nicht eingerichtet. Fällt der Server aus, sind Daten und Sicherung weg.
			{:else if !o.status}Eingerichtet, noch nichts übertragen
			{:else if o.status.ok}Letzte Kopie {fmt(o.status.at)}, {o.status.detail}
			{:else}<strong>Fehlgeschlagen am {fmt(o.status.at)}:</strong> {o.status.detail}{#if o.status.lastOk}{' '}Letzte gute Kopie: {fmt(o.status.lastOk)}{/if}{/if}
		</dd>
	</dl>
	{#if o.configured}
		<form method="POST" action="?/jetzt"><button class="btn secondary" type="submit" disabled={o.running}>Jetzt übertragen</button></form>
	{/if}
</section>

<section class="card" aria-labelledby="ziel">
	<h2 id="ziel">Zweiter Ort (SFTP)</h2>
	<p class="muted">Jede Nacht geht die neueste Sicherung verschlüsselt an einen Speicher bei einem anderen Anbieter: Datenbanken (14 Stände), Bilder und Chat-Medien (je 3 Stände). Der Anbieter sieht nur Dateinamen mit Datum und die Größe.</p>
	<form method="POST" action="?/speichern" class="grid" autocomplete="off">
		<div class="field"><label for="host">Server</label><input id="host" name="host" required value={o.host} placeholder="z. B. sftp.anbieter.de" spellcheck="false" autocapitalize="off" /></div>
		<div class="field"><label for="port">Port</label><input id="port" name="port" required inputmode="numeric" value={o.port} /></div>
		<div class="field"><label for="user">Benutzername</label><input id="user" name="user" required value={o.user} spellcheck="false" autocapitalize="off" autocomplete="off" /></div>
		<div class="field"><label for="path">Ordner</label><input id="path" name="path" required value={o.path} spellcheck="false" autocapitalize="off" /></div>
		<div class="field wide">
			<label for="password">Passwort des Speichers {#if o.configured}<span class="muted">(gespeichert, leer lassen zum Behalten)</span>{/if}</label>
			<input id="password" name="password" type="password" autocomplete="new-password" />
		</div>
		<div class="field">
			<label for="crypt">Sicherungspasswort {#if o.configured}<span class="muted">(leer lassen zum Behalten)</span>{:else}<span class="muted">(selbst festlegen, mind. 16 Zeichen)</span>{/if}</label>
			<input id="crypt" name="crypt" type="password" autocomplete="new-password" />
		</div>
		<div class="field"><label for="crypt2">Sicherungspasswort wiederholen</label><input id="crypt2" name="crypt2" type="password" autocomplete="new-password" /></div>
		<label class="check wide"><input type="checkbox" name="stored" /> <span>Ich bewahre das Sicherungspasswort und das <code>APP_SECRET</code> aus Portainer außerhalb des Servers auf, zum Beispiel im Passwortmanager. Ohne Sicherungspasswort ist die Kopie nicht lesbar.{#if o.configured}{' '}Bei einem neuen Passwort brauchen ältere Kopien weiter das alte.{/if}</span></label>
		{#if o.configured}
			<label class="check wide"><input type="checkbox" name="new_key" /> <span>Server-Schlüssel neu einlesen (nur wenn der Anbieter einen Wechsel bestätigt)</span></label>
		{/if}
		<div class="wide"><button class="btn" type="submit">Speichern und Probe machen</button></div>
	</form>
	{#if o.fingerprints.length}
		<details>
			<summary>Fingerabdruck des Speicher-Servers</summary>
			<p class="muted small">Zum Vergleich mit den Angaben des Anbieters.</p>
			<ul class="fp">{#each o.fingerprints as f (f.type)}<li><code>{f.type} {f.fp}</code></li>{/each}</ul>
		</details>
	{/if}
	<p class="muted small">Trage den Anbieter danach auch unter <a href="/admin/rechtstexte">Rechtstexte</a> ein, damit er in der Datenschutzerklärung steht.</p>
	{#if o.configured}
		<form method="POST" action="?/entfernen"><button class="btn danger small" type="submit">Zugang entfernen</button></form>
	{/if}
</section>

<style>
	.card {
		background: var(--surface);
		border-radius: var(--radius-m);
		padding: var(--sp-5);
		max-width: 48rem;
		display: grid;
		gap: var(--sp-4);
		margin-top: var(--sp-4);
	}
	.card h2,
	p,
	dd {
		margin: 0;
	}
	dl {
		display: grid;
		gap: var(--sp-1) var(--sp-4);
		margin: 0;
	}
	dt {
		font-weight: 700;
	}
	.grid {
		display: grid;
		gap: var(--sp-3) var(--sp-4);
	}
	@media (min-width: 640px) {
		.grid {
			grid-template-columns: 1fr 1fr;
		}
		.wide {
			grid-column: 1 / -1;
		}
	}
	.field input {
		width: 100%;
	}
	.check {
		display: flex;
		gap: var(--sp-2);
		align-items: flex-start;
	}
	.check input {
		margin-top: 0.3em;
		width: 1.1rem;
		height: 1.1rem;
		flex: none;
	}
	.fp {
		margin: 0;
		padding-left: 1.2rem;
	}
	.fp code {
		overflow-wrap: anywhere;
	}
	.small {
		font-size: var(--fs-s);
	}
	details summary {
		cursor: pointer;
		font-weight: 700;
	}
</style>
