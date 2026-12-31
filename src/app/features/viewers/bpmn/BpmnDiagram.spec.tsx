/* eslint-disable testing-library/no-node-access -- what is checked is the SVG the diagram is made of */
import {
	cleanup,
	fireEvent,
	render,
	screen,
	within,
} from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { bpmn, diagram, flow, LABELS, line, shape } from './bpmn.fixture.ts';
import { BpmnDiagram } from './BpmnDiagram.tsx';

const FILE = bpmn(`<process id="P">
<startEvent id="S" name="Begin" />
<userTask id="A" name="Revisión médica" camunda:assignee="demo"><documentation>Read it &lt;b>twice&lt;/b>.</documentation></userTask>
<exclusiveGateway id="G" name="Right?" />
<subProcess id="B" name="Revisar pago"><task id="C" name="Charge" /></subProcess>
${flow('F1', 'S', 'A')}
${flow('F2', 'A', 'G')}
${flow('F3', 'G', 'B', 'yes')}
</process>
${diagram(
	'P',
	[
		shape('S', [0, 22, 36, 36]),
		shape('A', [100, 0, 100, 80]),
		shape('G', [300, 15, 50, 50]),
		shape('B', [450, 0, 100, 80], 'isExpanded="false"'),
		line('F1', [36, 40], [100, 40]),
		line('F2', [200, 40], [300, 40]),
		line('F3', [350, 40], [450, 40]),
	].join(''),
	'id="D1" name="Main"',
)}
${diagram('B', shape('C', [0, 0, 100, 80]), 'id="D2"')}`);

const show = async (text = FILE) => {
	const onShow = vi.fn<(line: number) => void>();
	const view = render(
		<BpmnDiagram labels={LABELS} onShow={onShow} text={text} />,
	);
	const pane = await screen.findByRole('group', { name: /^BPMN diagram/u });

	return {
		...view,
		onShow,
		pane,
		user: userEvent.setup(),
		edge: (id: string) => pane.querySelector(`[data-edge="${id}"]`)!,
		layer: () => pane.querySelector('svg > g')!.getAttribute('transform'),
		node: (id: string) =>
			pane.querySelector<SVGElement>(`[data-node="${id}"]`)!,
		edit: (next: string) =>
			view.rerender(
				<BpmnDiagram labels={LABELS} onShow={onShow} text={next} />,
			),
	};
};

const panel = () => screen.queryByRole('complementary', { name: 'Details' });

afterEach(cleanup);

describe('BpmnDiagram', () => {
	test('draws the nodes and the flows, each named by what it is', async () => {
		const { node, pane } = await show();

		expect(pane).toHaveAccessibleName('BPMN diagram: Main');
		expect(pane.querySelectorAll('[data-node]')).toHaveLength(4);
		expect(pane.querySelectorAll('[data-edge]')).toHaveLength(3);
		expect(node('A')).toHaveAccessibleName('userTask: Revisión médica');
		expect(node('S')).toHaveTextContent('Begin');
	});

	test('marks the flows of the node under the pointer', async () => {
		const { edge, node, pane } = await show();
		const states = () =>
			['F1', 'F2', 'F3'].map((id) => edge(id).getAttribute('data-state'));

		fireEvent.pointerOver(node('A').querySelector('rect')!);

		expect(states()).toStrictEqual(['active', 'active', 'dim']);

		fireEvent.pointerOver(pane.querySelector('svg')!);

		expect(states()).toStrictEqual([null, null, null]);
	});

	test('tells of the node that is pressed, as plain text, and goes to its line', async () => {
		const { node, onShow, user } = await show();

		expect(panel()).not.toBeInTheDocument();

		await user.click(node('A'));

		const details = within(panel()!);

		expect(node('A')).toHaveAttribute('aria-pressed', 'true');
		expect(
			details.getByRole('heading', { name: 'Revisión médica' }),
		).toBeInTheDocument();
		expect(details.getByText('Read it <b>twice</b>.')).toBeInTheDocument();
		expect(details.getByText('camunda:assignee')).toBeInTheDocument();
		expect(details.getByText('demo')).toBeInTheDocument();

		await user.click(
			details.getByRole('button', { name: 'See in the source' }),
		);

		expect(onShow).toHaveBeenCalledExactlyOnceWith(5);

		// its flows are followed from the panel
		await user.click(details.getByRole('button', { name: 'Right?' }));

		expect(within(panel()!).getByText('sequenceFlow')).toBeInTheDocument();

		await user.click(
			within(panel()!).getByRole('button', { name: 'Right?' }),
		);

		expect(node('G')).toHaveAttribute('aria-pressed', 'true');

		await user.click(
			within(panel()!).getByRole('button', { name: 'Close the details' }),
		);

		expect(panel()).not.toBeInTheDocument();
		expect(node('G')).toHaveFocus();
	});

	test('goes through the nodes with the arrows, and chooses with Enter', async () => {
		const { node, pane, user } = await show();

		expect(pane.querySelectorAll('[data-node][tabindex="0"]')).toHaveLength(
			1,
		);

		node('S').focus();
		await user.keyboard('{ArrowRight}{ArrowRight}');

		expect(node('G')).toHaveFocus();
		expect(node('G')).toHaveAttribute('tabindex', '0');

		await user.keyboard('{Enter}');

		expect(within(panel()!).getByText('exclusiveGateway')).toBeVisible();

		await user.keyboard('{Escape}');

		expect(panel()).not.toBeInTheDocument();
		expect(node('G')).toHaveFocus();
	});

	test('finds nodes by name, with no regard to case or accents', async () => {
		const { node, user } = await show();
		const found = () =>
			['A', 'B'].map((id) => node(id).getAttribute('data-found'));

		await user.type(
			screen.getByRole('searchbox', { name: 'Find a step' }),
			'REVISI',
		);

		expect(screen.getByText('1 of 1')).toBeInTheDocument();
		expect(found()).toStrictEqual(['current', null]);

		await user.keyboard('{Backspace}');

		expect(screen.getByText('1 of 2')).toBeInTheDocument();

		await user.keyboard('{Enter}');

		expect(screen.getByText('2 of 2')).toBeInTheDocument();
		expect(found()).toStrictEqual(['match', 'current']);

		await user.click(screen.getByRole('button', { name: 'Next match' }));

		expect(found()).toStrictEqual(['current', 'match']);

		await user.type(screen.getByRole('searchbox'), 'zzz');

		expect(screen.getByText('0 of 0')).toBeInTheDocument();
		expect(
			screen.getByRole('button', { name: 'Next match' }),
		).toBeDisabled();
	});

	test('opens the diagram of a closed sub-process, and goes back', async () => {
		const { node, user } = await show();
		const chooser = () =>
			screen.getByRole('combobox', { name: 'Diagram of the file' });

		await user.click(node('B'));
		await user.click(
			screen.getByRole('button', { name: 'Open its diagram' }),
		);

		expect(
			await screen.findByRole('button', { name: 'task: Charge' }),
		).toBeInTheDocument();
		expect(chooser()).toHaveDisplayValue('Revisar pago');

		await user.click(screen.getByRole('button', { name: 'Back to Main' }));

		expect(chooser()).toHaveDisplayValue('Main');

		await user.selectOptions(chooser(), 'Revisar pago');

		expect(
			screen.getByRole('button', { name: 'task: Charge' }),
		).toBeInTheDocument();
	});

	test('keeps the last diagram while the text cannot be read, and says why', async () => {
		const { edit, node, pane } = await show();

		edit(FILE.replace('</process>', ''));

		await expect(screen.findByRole('alert')).resolves.toHaveTextContent(
			/^Invalid: line \d+: \S/u,
		);
		expect(pane.querySelectorAll('[data-node]')).toHaveLength(4);

		edit(FILE.replace('Begin', 'Started'));

		await expect(
			screen.findByRole('button', { name: 'startEvent: Started' }),
		).resolves.toBe(node('S'));
		expect(screen.queryByRole('alert')).not.toBeInTheDocument();
	});

	test('says so when there is nothing to draw, or nothing it can read', async () => {
		const view = render(<BpmnDiagram labels={LABELS} text='' />);

		await expect(
			screen.findByText('Nothing to draw'),
		).resolves.toBeInTheDocument();

		view.rerender(<BpmnDiagram labels={LABELS} text='<html />' />);

		await expect(screen.findByRole('alert')).resolves.toHaveTextContent(
			'Invalid: not BPMN',
		);
	});

	test('says when the places are not of the file', async () => {
		const { pane } = await show(
			bpmn('<process id="P"><task id="T" name="Alone" /></process>'),
		);

		expect(screen.getByText('Placed here')).toBeInTheDocument();
		expect(pane.querySelectorAll('[data-node]')).toHaveLength(1);
		expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
	});

	test('zooms with its buttons and its keys, and shows everything again', async () => {
		const { layer, pane, user } = await show();
		const fitted = layer();

		await user.click(screen.getByRole('button', { name: 'Zoom in' }));

		expect(layer()).toContain('scale(1.2)');

		fireEvent.keyDown(pane, { key: '-' });
		fireEvent.keyDown(pane, { key: '-' });

		expect(layer()).toMatch(/scale\(0\.83\d*\)/u);

		fireEvent.keyDown(pane, { key: '0' });

		expect(layer()).toBe(fitted);
	});

	test('moves with the pointer that drags it, and a drag chooses nothing', async () => {
		const { layer, node, pane } = await show();
		const task = node('A');

		fireEvent.pointerDown(task, { button: 0, clientX: 10, clientY: 10 });
		// as still as a hand is
		fireEvent.pointerMove(task, { clientX: 12, clientY: 10 });

		expect(layer()).toBe('translate(0 0) scale(1)');

		fireEvent.pointerMove(task, { clientX: 40, clientY: 25 });
		fireEvent.pointerUp(task);
		fireEvent.click(pane);
		fireEvent.pointerMove(task, { clientX: 400, clientY: 400 });

		expect(layer()).toBe('translate(30 15) scale(1)');
		expect(panel()).not.toBeInTheDocument();
	});
});
