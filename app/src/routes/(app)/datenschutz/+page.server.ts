import type { PageServerLoad } from './$types';
import { db } from '$lib/server/db';
import { getLegal, legalBlocks, legalTexts, textsCheckedAt } from '$lib/server/legal';

export const load: PageServerLoad = async () => {
	const l = await getLegal(db());
	return { blocks: legalBlocks(legalTexts(l).privacy), checkedAt: textsCheckedAt(l), updatedAt: l.updated_at };
};
