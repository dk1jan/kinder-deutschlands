import type { PageServerLoad } from './$types';
import { db } from '$lib/server/db';
import { getLegal, legalBlocks, legalTexts, textsCheckedAt } from '$lib/server/legal';
import { TERMS_VERSION } from '$lib/server/terms';

export const load: PageServerLoad = async () => {
	const l = await getLegal(db());
	return { blocks: legalBlocks(legalTexts(l).terms), checkedAt: textsCheckedAt(l), version: TERMS_VERSION };
};
