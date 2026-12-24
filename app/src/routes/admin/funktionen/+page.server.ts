import type { Actions, PageServerLoad } from './$types';
import { requireAction } from '$lib/server/guard';
import { db } from '$lib/server/db';
import { featureStates, saveFeatures } from '$lib/server/features';

export const load: PageServerLoad = async (event) => {
	await requireAction(event, 'settings.manage');
	return { states: await featureStates(db()) };
};

export const actions: Actions = {
	default: async (event) => {
		const user = await requireAction(event, 'settings.manage');
		await saveFeatures(db(), user.id, Object.fromEntries(await event.request.formData()));
		return { ok: true };
	}
};
