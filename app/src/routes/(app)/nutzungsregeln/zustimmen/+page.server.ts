import { redirect } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { db } from '$lib/server/db';
import { safeRedirectTarget } from '$lib/server/auth';
import { getLegal, legalBlocks, legalTexts, textsCheckedAt } from '$lib/server/legal';
import { acceptTerms, termsAccepted } from '$lib/server/terms';

export const load: PageServerLoad = async ({ locals, url }) => {
	const next = safeRedirectTarget(url.searchParams.get('weiter'), '/profil');
	if (!locals.user) redirect(303, `/anmelden?weiter=${encodeURIComponent(next)}`);
	if (!locals.session?.mfaVerified) redirect(303, `/anmelden/code?weiter=${encodeURIComponent(next)}`);
	if (termsAccepted(locals.user.terms_version)) redirect(303, next);
	const l = await getLegal(db());
	return { blocks: legalBlocks(legalTexts(l).terms), checkedAt: textsCheckedAt(l), again: !!locals.user.terms_version };
};

export const actions: Actions = {
	default: async ({ locals, url }) => {
		if (!locals.user || !locals.session?.mfaVerified) redirect(303, '/anmelden');
		await acceptTerms(db(), locals.user.id);
		redirect(303, safeRedirectTarget(url.searchParams.get('weiter'), '/profil'));
	}
};
