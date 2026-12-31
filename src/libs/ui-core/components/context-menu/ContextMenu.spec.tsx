import {
	act,
	cleanup,
	fireEvent,
	render,
	screen,
	within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { mockPopover } from '../../__mocks__/popover.mock.ts';
import {
	closeContextMenu,
	ContextMenuHost,
	type ContextMenuItem,
	showContextMenu,
} from './ContextMenu.tsx';

const renderTarget = (items?: readonly ContextMenuItem[]) => {
	const handlers = { close: vi.fn(), rename: vi.fn(), split: vi.fn() };
	const entries: readonly ContextMenuItem[] = items ?? [
		{
			id: 'rename',
			hint: 'F2',
			icon: 'edit',
			label: 'Rename',
			onSelect: handlers.rename,
		},
		{
			id: 'split',
			disabled: true,
			label: 'Split',
			onSelect: handlers.split,
		},
		{ type: 'separator' },
		{
			label: 'Color',
			type: 'group',
			items: [
				{ id: 'blue', checked: true, label: 'Blue' },
				{ id: 'green', checked: false, label: 'Green' },
			],
		},
		{
			id: 'close',
			label: 'Close',
			onSelect: handlers.close,
			tone: 'danger',
		},
	];

	render(
		<>
			<button
				onContextMenu={(event) =>
					showContextMenu(event, entries, { label: 'Tab actions' })
				}
				type='button'
			>
				Tab
			</button>
			<ContextMenuHost />
		</>,
	);

	const target = screen.getByRole('button', { name: 'Tab' });

	return {
		handlers,
		target,
		open: () => {
			target.focus();

			// whether the menu of the browser was prevented
			return !fireEvent.contextMenu(target, {
				clientX: 40,
				clientY: 60,
			});
		},
	};
};

/** A menu with two submenus, one of them with a submenu of its own. */
const renderSubmenus = () => {
	const moves = { left: vi.fn(), main: vi.fn(), path: vi.fn() };
	const target = renderTarget([
		{ id: 'rename', icon: 'edit', label: 'Rename' },
		{
			icon: 'arrow-right',
			label: 'Move to',
			type: 'submenu',
			items: [
				{ id: 'left', label: 'Left bar', onSelect: moves.left },
				{ id: 'right', disabled: true, label: 'Right bar' },
				{
					label: 'Window',
					type: 'submenu',
					items: [
						{ id: 'main', label: 'Main', onSelect: moves.main },
					],
				},
			],
		},
		{
			items: [{ id: 'path', label: 'Path', onSelect: moves.path }],
			label: 'Copy as',
			type: 'submenu',
		},
		{
			disabled: true,
			items: [{ id: 'editor', label: 'Editor' }],
			label: 'Open with',
			type: 'submenu',
		},
		{ items: [], label: 'Nothing', type: 'submenu' },
	]);

	return { ...target, moves };
};

const row = (name: string) => screen.getByRole('menuitem', { name });

describe('ContextMenu', () => {
	// hooks
	beforeEach(() => {
		mockPopover();
	});

	afterEach(() => {
		act(closeContextMenu);
		cleanup();
	});

	// tests
	test('opens at the pointer with its items, the focus on the first', () => {
		const { open } = renderTarget();

		expect(screen.queryByRole('menu')).not.toBeInTheDocument();
		expect(open()).toBe(true);

		const menu = screen.getByRole('menu', { name: 'Tab actions' });

		expect(
			within(menu)
				.getAllByRole('menuitem')
				.map((item) => item.textContent),
		).toStrictEqual(['RenameF2', 'Split', 'Close']);
		expect(screen.getByRole('menuitem', { name: /Rename/u })).toHaveFocus();
		// the panel that is placed is the one that holds the menu
		// eslint-disable-next-line testing-library/no-node-access
		expect(menu.parentElement).toHaveStyle({ left: '40px', top: '62px' });
	});

	test('draws lines, groups and choices with their roles', () => {
		const { open } = renderTarget();

		open();

		expect(screen.getByRole('separator')).toBeInTheDocument();

		const group = screen.getByRole('group', { name: 'Color' });

		expect(
			within(group).getByRole('menuitemcheckbox', { name: 'Blue' }),
		).toBeChecked();
		expect(
			within(group).getByRole('menuitemcheckbox', { name: 'Green' }),
		).not.toBeChecked();
	});

	test('moves with the arrows over the disabled items, and chooses with Enter', async () => {
		const user = userEvent.setup();
		const { handlers, open, target } = renderTarget();

		open();
		await user.keyboard('{ArrowDown}');

		// the disabled one is skipped
		expect(
			screen.getByRole('menuitemcheckbox', { name: 'Blue' }),
		).toHaveFocus();

		await user.keyboard('{Home}{ArrowUp}');

		expect(screen.getByRole('menuitem', { name: 'Close' })).toHaveFocus();

		await user.keyboard('{Enter}');

		expect(handlers.close).toHaveBeenCalledOnce();
		expect(screen.queryByRole('menu')).not.toBeInTheDocument();
		expect(target).toHaveFocus();
	});

	test('a disabled item does nothing and keeps the menu', async () => {
		const user = userEvent.setup();
		const { handlers, open } = renderTarget();

		open();
		await user.click(screen.getByRole('menuitem', { name: 'Split' }));

		expect(handlers.split).not.toHaveBeenCalled();
		expect(screen.getByRole('menu')).toBeInTheDocument();
	});

	test('a click chooses once and closes', async () => {
		const user = userEvent.setup();
		const { handlers, open } = renderTarget();

		open();
		await user.click(screen.getByRole('menuitem', { name: /Rename/u }));

		expect(handlers.rename).toHaveBeenCalledOnce();
		expect(screen.queryByRole('menu')).not.toBeInTheDocument();
	});

	test('Escape closes and gives the focus back', async () => {
		const user = userEvent.setup();
		const { handlers, open, target } = renderTarget();

		open();
		await user.keyboard('{Escape}');

		expect(screen.queryByRole('menu')).not.toBeInTheDocument();
		expect(target).toHaveFocus();
		expect(handlers.rename).not.toHaveBeenCalled();
	});

	test('a press outside, a scroll, a resize and the window left close it', async () => {
		const user = userEvent.setup();
		const { open } = renderTarget();

		open();
		await user.click(document.body);

		expect(screen.queryByRole('menu')).not.toBeInTheDocument();

		for (const event of ['scroll', 'resize', 'blur']) {
			open();

			expect(screen.getByRole('menu')).toBeInTheDocument();

			fireEvent(window, new Event(event));

			expect(screen.queryByRole('menu')).not.toBeInTheDocument();
		}
	});

	test('a scroll of something else leaves it open, one of what it is on does not', () => {
		const { open, target } = renderTarget();

		open();

		const other = document.createElement('div');

		document.body.append(other);
		fireEvent.scroll(other);

		expect(screen.getByRole('menu')).toBeInTheDocument();

		// nor does the field a terminal keeps for the keyboard
		const field = document.createElement('textarea');

		document.body.append(field);
		fireEvent.scroll(field);

		expect(screen.getByRole('menu')).toBeInTheDocument();

		field.remove();
		other.remove();
		// eslint-disable-next-line testing-library/no-node-access -- what scrolls holds it
		fireEvent.scroll(target.parentElement!);

		expect(screen.queryByRole('menu')).not.toBeInTheDocument();
	});

	test('opens under an element when a key asks for it', () => {
		const { target } = renderTarget();

		vi.spyOn(target, 'getBoundingClientRect').mockReturnValue(
			new DOMRect(100, 50, 80, 20),
		);
		act(() => {
			showContextMenu(target, [{ id: 'one', label: 'One' }]);
		});

		// eslint-disable-next-line testing-library/no-node-access
		expect(screen.getByRole('menu').parentElement).toHaveStyle({
			left: '100px',
		});
		expect(screen.getByRole('menuitem', { name: 'One' })).toHaveFocus();
	});

	test('an empty list opens nothing, and leaves the menu of the browser', () => {
		const { open } = renderTarget([]);

		expect(open()).toBe(false);
		expect(screen.queryByRole('menu')).not.toBeInTheDocument();
	});

	test('a row shows small choices the arrows across move along', async () => {
		const user = userEvent.setup();
		const choose = vi.fn();
		const { open } = renderTarget([
			{
				label: 'Color',
				type: 'row',
				items: [
					{ id: 'blue', checked: true, label: 'Blue' },
					{ id: 'green', label: 'Green', onSelect: choose },
				],
			},
		]);

		open();

		const row = within(screen.getByRole('group', { name: 'Color' }));
		const blue = row.getByRole('menuitemcheckbox', { name: 'Blue' });
		const green = row.getByRole('menuitemcheckbox', { name: 'Green' });

		expect(blue).toHaveFocus();
		expect(blue).toBeChecked();
		expect(green).not.toBeChecked();

		await user.keyboard('{ArrowRight}');

		expect(green).toHaveFocus();

		// past the end, it goes around
		await user.keyboard('{ArrowRight}');

		expect(blue).toHaveFocus();

		await user.keyboard('{ArrowLeft}{Enter}');

		expect(choose).toHaveBeenCalledOnce();
		expect(screen.queryByRole('menu')).not.toBeInTheDocument();
	});

	test('a row keeps its name with a label that is not drawn', () => {
		const { open } = renderTarget([
			{
				isLabelHidden: true,
				label: 'Icon',
				type: 'row',
				items: [{ id: 'star', icon: 'star', label: 'Star' }],
			},
		]);

		open();

		expect(screen.getByRole('group', { name: 'Icon' })).toBeVisible();
		expect(screen.queryByText('Icon')).not.toBeInTheDocument();
	});

	test('modes change what is under them, and the menu stays open', async () => {
		const user = userEvent.setup();
		const choose = vi.fn();
		const { open } = renderTarget([
			{
				initial: 'picture',
				label: 'Look',
				type: 'modes',
				modes: [
					{
						id: 'icon',
						items: [
							{ id: 'star', label: 'Star', onSelect: choose },
						],
						label: 'Icon',
					},
					{
						id: 'picture',
						items: [{ id: 'fox', label: 'Fox' }],
						label: 'Picture',
					},
				],
			},
		]);

		open();

		const mode = (name: string) =>
			screen.getByRole('menuitemradio', { name });

		expect(mode('Picture')).toBeChecked();
		expect(mode('Icon')).toHaveFocus();
		expect(screen.getByRole('menuitem', { name: 'Fox' })).toBeVisible();

		await user.keyboard('{Enter}');

		expect(mode('Icon')).toBeChecked();
		expect(
			screen.queryByRole('menuitem', { name: 'Fox' }),
		).not.toBeInTheDocument();

		await user.keyboard('{ArrowRight}');

		expect(mode('Picture')).toHaveFocus();

		await user.keyboard('{ArrowDown}{Enter}');

		expect(choose).toHaveBeenCalledOnce();
		expect(screen.queryByRole('menu')).not.toBeInTheDocument();
	});

	test('a submenu is a row that says it has a menu, closed at first', () => {
		const { open } = renderSubmenus();

		open();

		expect(row('Move to')).toHaveAttribute('aria-haspopup', 'menu');
		expect(row('Move to')).toHaveAttribute('aria-expanded', 'false');
		expect(row('Move to')).not.toHaveAttribute('aria-controls');
		expect(screen.getAllByRole('menu')).toHaveLength(1);
		expect(
			screen.queryByRole('menuitem', { name: 'Left bar' }),
		).not.toBeInTheDocument();
	});

	test('a submenu opens when the pointer rests on its row, the focus where it was', async () => {
		const user = userEvent.setup();
		const { open } = renderSubmenus();

		open();
		await user.hover(row('Move to'));

		// not at once: the pointer may only be crossing it
		expect(screen.getAllByRole('menu')).toHaveLength(1);

		const submenu = await screen.findByRole('menu', { name: 'Move to' });

		expect(row('Move to')).toHaveAttribute('aria-expanded', 'true');
		expect(row('Move to')).toHaveAttribute('aria-controls', submenu.id);
		expect(
			within(submenu)
				.getAllByRole('menuitem')
				.map((item) => item.textContent),
		).toStrictEqual(['Left bar', 'Right bar', 'Window']);
		expect(row('Rename')).toHaveFocus();
	});

	test('a press on the row of a submenu opens it at once', async () => {
		const user = userEvent.setup();
		const { open } = renderSubmenus();

		open();
		await user.click(row('Copy as'));

		expect(
			screen.getByRole('menu', { name: 'Copy as' }),
		).toBeInTheDocument();
		// the menu stays: the row is not an action
		expect(
			screen.getByRole('menu', { name: 'Tab actions' }),
		).toBeInTheDocument();
	});

	test('one submenu is open at a time: the pointer on another row changes it', async () => {
		const user = userEvent.setup();
		const { open } = renderSubmenus();

		open();
		await user.click(row('Move to'));
		await user.hover(row('Copy as'));

		await expect(
			screen.findByRole('menu', { name: 'Copy as' }),
		).resolves.toBeInTheDocument();
		expect(
			screen.queryByRole('menu', { name: 'Move to' }),
		).not.toBeInTheDocument();
		expect(row('Move to')).toHaveAttribute('aria-expanded', 'false');
	});

	test('the pointer that reaches the submenu keeps it, whatever it crossed', async () => {
		const user = userEvent.setup();
		const { open } = renderSubmenus();

		open();
		await user.click(row('Move to'));
		// on its way across, it goes over the row below
		await user.hover(row('Copy as'));
		await user.hover(row('Left bar'));
		await new Promise((resolve) => {
			setTimeout(resolve, 400);
		});

		expect(
			screen.getByRole('menu', { name: 'Move to' }),
		).toBeInTheDocument();
		expect(
			screen.queryByRole('menu', { name: 'Copy as' }),
		).not.toBeInTheDocument();
	});

	test('the keys open a submenu, and close it alone giving the focus back to its row', async () => {
		const user = userEvent.setup();
		const { open } = renderSubmenus();

		open();
		await user.keyboard('{ArrowDown}{ArrowRight}');

		expect(row('Left bar')).toHaveFocus();

		// its arrows stay in it, over the disabled one
		await user.keyboard('{ArrowDown}');

		expect(row('Window')).toHaveFocus();

		await user.keyboard('{ArrowDown}');

		expect(row('Left bar')).toHaveFocus();

		await user.keyboard('{ArrowLeft}');

		expect(
			screen.queryByRole('menu', { name: 'Move to' }),
		).not.toBeInTheDocument();
		expect(row('Move to')).toHaveFocus();
		expect(
			screen.getByRole('menu', { name: 'Tab actions' }),
		).toBeInTheDocument();

		for (const key of ['{Enter}', ' ']) {
			await user.keyboard(key);

			expect(row('Left bar')).toHaveFocus();

			// Escape closes that level, not the menu
			await user.keyboard('{Escape}');

			expect(row('Move to')).toHaveFocus();
			expect(screen.getAllByRole('menu')).toHaveLength(1);
		}

		await user.keyboard('{Escape}');

		expect(screen.queryByRole('menu')).not.toBeInTheDocument();
	});

	test('a submenu holds another, each closed by its own key', async () => {
		const user = userEvent.setup();
		const { open } = renderSubmenus();

		open();
		await user.keyboard('{ArrowDown}{ArrowRight}{End}{ArrowRight}');

		expect(row('Main')).toHaveFocus();
		expect(screen.getAllByRole('menu')).toHaveLength(3);

		await user.keyboard('{ArrowLeft}');

		expect(row('Window')).toHaveFocus();
		expect(screen.getAllByRole('menu')).toHaveLength(2);

		await user.keyboard('{ArrowLeft}');

		expect(row('Move to')).toHaveFocus();
		expect(screen.getAllByRole('menu')).toHaveLength(1);
	});

	test('choosing an action of a submenu closes the whole menu and gives the focus back', async () => {
		const user = userEvent.setup();
		const { moves, open, target } = renderSubmenus();

		open();
		await user.keyboard('{ArrowDown}{ArrowRight}{End}{ArrowRight}{Enter}');

		expect(moves.main).toHaveBeenCalledOnce();
		expect(screen.queryByRole('menu')).not.toBeInTheDocument();
		expect(target).toHaveFocus();

		open();
		await user.click(row('Move to'));
		await user.click(row('Left bar'));

		expect(moves.left).toHaveBeenCalledOnce();
		expect(screen.queryByRole('menu')).not.toBeInTheDocument();
	});

	test('the arrows that go on from the row of a submenu the pointer opened close it', async () => {
		const user = userEvent.setup();
		const { open } = renderSubmenus();

		open();
		await user.click(row('Move to'));
		await user.keyboard('{ArrowDown}');

		expect(row('Copy as')).toHaveFocus();
		expect(
			screen.queryByRole('menu', { name: 'Move to' }),
		).not.toBeInTheDocument();
	});

	test.each(['Open with', 'Nothing'])(
		'a submenu that is disabled or empty opens nothing: %s',
		async (name) => {
			const user = userEvent.setup();
			const { open } = renderSubmenus();

			open();

			expect(row(name)).toHaveAttribute('aria-disabled', 'true');

			await user.click(row(name));
			await user.hover(row(name));
			await new Promise((resolve) => {
				setTimeout(resolve, 250);
			});

			expect(screen.getAllByRole('menu')).toHaveLength(1);

			// the keys go over it
			await user.keyboard('{End}');

			expect(row('Copy as')).toHaveFocus();
		},
	);

	test('in a page written from the right, a submenu opens with the left arrow', async () => {
		const user = userEvent.setup();
		const { open } = renderSubmenus();

		document.documentElement.dir = 'rtl';
		open();
		await user.keyboard('{ArrowDown}{ArrowRight}');

		expect(screen.getAllByRole('menu')).toHaveLength(1);

		await user.keyboard('{ArrowLeft}');

		expect(row('Left bar')).toHaveFocus();

		await user.keyboard('{ArrowRight}');
		document.documentElement.removeAttribute('dir');

		expect(row('Move to')).toHaveFocus();
	});
});
