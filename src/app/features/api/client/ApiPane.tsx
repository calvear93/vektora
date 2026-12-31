import { onDemand } from '../../system/on-demand.tsx';

/** The client of APIs: its fields are editors, and come with the first request. */
export const ApiPane = onDemand(
	async () => (await import('./ApiClient.tsx')).ApiClient,
);
