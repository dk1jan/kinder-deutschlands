// Nutzungsregeln und Zustimmung (F-070, D-099). Der Text beschreibt, was das System wirklich tut (Moderation, Einspruch,
// Kontolöschung). Neue Fassung: Text ändern UND TERMS_VERSION hochsetzen – dann werden alle Mitglieder einmal neu gefragt.
import type { Sql } from './db';
import { audit } from './audit';
import type { LegalSettings } from './legal';

/** Fassung als Datum (JJJJ-MM-TT), damit „älter als“ ein einfacher Textvergleich ist. */
export const TERMS_VERSION = '2026-12-26';

export function termsText(l: LegalSettings): string {
	const mail = l.imprint.email.trim() || '[E-Mail – fehlt, bitte in der Verwaltung eintragen]';
	return `## 1. Worum es geht
Kinder Deutschlands ist ein kostenloses Netzwerk für Eltern und andere erwachsene Bezugspersonen. Du findest hier Orte und Informationen für Familien und kannst dich mit anderen austauschen. Anbieter und Kontakt stehen im Impressum.

## 2. Dein Konto
Du musst volljährig sein. Nutze eine eigene E-Mail-Adresse, halte dein Passwort geheim und gib dein Konto nicht weiter.

## 3. So gehen wir miteinander um
Sei freundlich und respektvoll. Nicht erlaubt sind:
- Beleidigungen, Drohungen, Hass und Diskriminierung
- Belästigung und unerwünschte Kontaktaufnahme
- Betrug, Spam und versteckte Werbung
- bewusst falsche Angaben, zum Beispiel zu Orten oder Warnungen
- rechtswidrige Inhalte jeder Art

## 4. Kinder schützen
Stelle keine Fotos ein, auf denen fremde Kinder erkennbar sind. Veröffentliche keine Namen, Adressen, Schulen, Kitas oder Tagesabläufe von Kindern. Inhalte, die Kinder sexualisieren oder gefährden, führen zur Sperre und werden den Behörden gemeldet.

## 5. Private Daten
Veröffentliche keine Telefonnummern, Adressen oder Kontodaten, weder deine noch die anderer Personen. Gib Inhalte aus privaten Chats nicht ohne Zustimmung weiter.

## 6. Deine Inhalte
Deine Beiträge und Fotos bleiben deine. Du erlaubst uns nur, sie auf Kinder Deutschlands zu speichern und den Personen anzuzeigen, für die du sie freigibst. Stelle nur ein, woran du die Rechte hast.

## 7. Treffen
Triff Menschen, die du noch nicht kennst, an öffentlichen Orten. Wir prüfen die Identität der Mitglieder nicht. Für dein Kind bleibst du selbst verantwortlich.

## 8. Informationen auf der Seite
Angaben zu Orten, Wetter und Leistungen können unvollständig oder veraltet sein. Sie ersetzen keine medizinische oder rechtliche Beratung. Im Notfall wähle 112.

## 9. Inhalte melden
Nutze „Melden“ direkt am Inhalt. Ohne Konto kannst du an ${mail} schreiben. Nenne bitte den Link und den Grund.

## 10. Wie wir moderieren
Automatische Filter markieren auffällige Beiträge und können sie bis zur Prüfung zurückhalten. Über das Entfernen entscheidet immer ein Mensch. Möglich sind Hinweis, Ausblenden, Entfernen, zeitweise Einschränkung und Sperre des Kontos. Du bekommst eine Begründung und kannst gegen Entscheidungen zu deinen Inhalten Einspruch einlegen. Gegen eine Kontosperre kannst du dich per E-Mail an ${mail} wenden.

## 11. Ende der Nutzung
Du kannst dein Konto jederzeit unter „Mein Konto“ löschen. Wir können das Angebot ändern oder einstellen und kündigen das rechtzeitig an, wenn es möglich ist.

## 12. Haftung
Wir haften nach den gesetzlichen Vorschriften. Eine ständige Verfügbarkeit können wir nicht zusagen.

## 13. Änderungen
Bei wichtigen Änderungen dieser Regeln fragen wir dich erneut um Zustimmung.

## Kontakt für Nutzer und Behörden
${mail}, auf Deutsch.`;
}

/** Hat das Mitglied der aktuellen (oder einer neueren) Fassung zugestimmt? */
export function termsAccepted(version: string | null | undefined): boolean {
	return !!version && version >= TERMS_VERSION;
}

export async function acceptTerms(sql: Sql, userId: string): Promise<void> {
	const r = await sql`update users set terms_version = ${TERMS_VERSION}, terms_accepted_at = now()
		where id = ${userId} and status = 'active' and (terms_version is null or terms_version < ${TERMS_VERSION})`;
	if (r.count) await audit(sql, { actorId: userId, action: 'terms.accepted', meta: { version: TERMS_VERSION } });
}

// Ohne Zustimmung bleiben erreichbar: Rechtstexte, Datenexport und Kontolöschung, Rückmeldung, Anmeldung und Verwaltung.
const FREE = /^\/(nutzungsregeln|datenschutz|impressum|feedback|anmelden|registrieren|email-bestaetigen|passwort-neu|passwort-vergessen|profil\/konto)(\/|$)/;

/** Muss vor dieser Seite noch zugestimmt werden? Nur beim Öffnen von Seiten, nie bei Schnittstellen oder Bildern. */
export function needsTerms(routeId: string | null, path: string, method: string): boolean {
	return method === 'GET' && !!routeId?.startsWith('/(app)') && !FREE.test(path);
}
