import { type KernelFault, type KernelsBridge } from './ipc.model.ts';

/** Why a cell did not run, as the core says it. */
const faulty = (fault: KernelFault) =>
	Object.assign(new Error(fault.kind), fault);

interface DemoKernel {
	values: Map<string, string>;
	/** Ends the loop that runs, with a reason when its program ends too. */
	end?: (fault?: KernelFault) => void;
}

/**
 * The programs of the notebooks, imitated for the preview and the specs. They know what
 * a few lines do: `print('…')`, `x = 1`, a name alone, `raise …`, and a loop that only
 * ends when it is stopped.
 *
 * @returns kernels bridge
 */
export const createDemoKernels = (): KernelsBridge => {
	const kernels = new Map<string, DemoKernel>();

	return {
		end: (id) => {
			kernels
				.get(id)
				?.end?.({ detail: '', kind: 'ended' } satisfies KernelFault);
			kernels.delete(id);

			return Promise.resolve();
		},
		find: (runtime) =>
			Promise.resolve(
				runtime === 'python'
					? '~/projects/api/.venv/bin/python'
					: '/usr/bin/node',
			),
		run: async ({ id, code, runtime }, onOutput) => {
			if (code.includes('no_runtime'))
				throw faulty({ detail: runtime, kind: 'missing' });

			const kernel: DemoKernel = kernels.get(id) ?? {
				values: new Map(),
			};

			kernels.set(id, kernel);
			await new Promise((resolve) => setTimeout(resolve, 60));

			const lines = code.split('\n').filter((line) => line.trim());

			for (const [index, line] of lines.entries()) {
				const said =
					/^(?:print|console\.log)\('(?<text>.*)'\);?$/u.exec(line)
						?.groups?.text;
				const put = /^(?<name>\w+) = (?<value>.+)$/u.exec(line)?.groups;
				const raised = /^raise (?<name>\w+)/u.exec(line)?.groups?.name;

				if (said !== undefined)
					onOutput([
						{ name: 'stdout', text: `${said}\n`, type: 'stream' },
					]);
				else if (put) kernel.values.set(put.name, put.value);
				else if (raised) {
					onOutput([
						{
							ename: raised,
							evalue: '',
							traceback: [`\u001B[31m${raised}\u001B[0m`],
							type: 'error',
						},
					]);

					return { isCut: false, ok: false };
				} else if (line.startsWith('while True')) {
					onOutput([
						{ name: 'stdout', text: 'working\n', type: 'stream' },
					]);

					const fault = await new Promise<KernelFault | undefined>(
						(resolve) => {
							kernel.end = resolve;
						},
					);

					kernel.end = undefined;
					if (fault) throw faulty(fault);
					onOutput([
						{
							ename: 'KeyboardInterrupt',
							evalue: '',
							traceback: ['\u001B[31mKeyboardInterrupt\u001B[0m'],
							type: 'error',
						},
					]);

					return { isCut: false, ok: false };
				} else if (index === lines.length - 1)
					onOutput([
						{
							type: 'result',
							data: {
								'text/plain':
									kernel.values.get(line.trim()) ??
									`ran ${line.trim()}`,
							},
						},
					]);
			}

			return { isCut: false, ok: true };
		},
		stop: (id) => {
			kernels.get(id)?.end?.();

			return Promise.resolve();
		},
	};
};
