import { prepareIpc } from '../ipc.ts';

/** A setup file of Vitest: there is no app, so the imitation of the core is ready. */
await prepareIpc();
