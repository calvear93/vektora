import { type DoneToDo, type DriveBridge, type ToDo } from './ipc.model.ts';

/** What the preview lets a check do: have Claude do something, as the core would. */
interface DrivePreview {
	__vektoraDo?: (
		todo: Partial<ToDo> & Pick<ToDo, 'name'>,
	) => Promise<DoneToDo | { error: string } | undefined>;
}

/**
 * What Claude does in the app, for the preview: nothing until a check asks for it.
 *
 * @param lastPane - gives the pane of the last terminal that was opened
 *
 * @returns the bridge
 */
export const createDemoDrive = (
	lastPane: () => string | undefined,
): DriveBridge => {
	const preview = globalThis as DrivePreview;
	const handlers = new Set<(todo: ToDo) => void>();
	const waiting = new Map<
		number,
		(told: DoneToDo | { error: string }) => void
	>();
	let count = 0;

	preview.__vektoraDo = (given) => {
		const todo: ToDo = {
			paneId: lastPane() ?? '',
			input: {},
			step: 'do',
			...given,
			id: ++count,
		};

		return new Promise((resolve) => {
			if (todo.step === 'done' || todo.step === 'refused')
				resolve(undefined);
			else waiting.set(todo.id, resolve);

			for (const handler of handlers) handler(todo);
		});
	};

	return {
		done: (id, told) => {
			waiting.get(id)?.(told);
			waiting.delete(id);

			return Promise.resolve();
		},
		onDo: (handler) => {
			handlers.add(handler);

			return Promise.resolve(() => handlers.delete(handler));
		},
		path: (dir, path) =>
			/(?:^|\/)\.(?:env|git)|^\.\.|^\//u.test(path)
				? Promise.reject(new Error(`${path} may hold secrets`))
				: Promise.resolve(`${dir.replaceAll('\\', '/')}/${path}`),
	};
};
