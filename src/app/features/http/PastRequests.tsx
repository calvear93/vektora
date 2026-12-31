import { Button, toast, useDialogs, useLocale } from '#libs/ui-core';
import { useAtom, useSetAtom } from 'jotai';
import { useState } from 'react';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { methodLabel } from '../api/client/method.model.ts';
import { loadApiFileAtom } from '../api/client/api-files.store.ts';
import {
	byDay,
	PAST_SIZE,
	type PastRequest,
	pastRequestsAtom,
} from '../api/client/past.store.ts';
import { nameOf } from '../files/files.model.ts';
import { MoreRow } from '../lists/MoreRow.tsx';
import { MENU_ICONS } from '../menus/menu-icons.ts';
import { showMenu } from '../menus/menu.model.ts';
import { parseHttpFile, statusTone } from '../viewers/http/http.model.ts';
import { openRequestsAtom } from '../workspace/workspace.store.ts';
import styles from './HttpPanel.module.css';

/** How many are drawn at first, and how many more each time. */
const PART = 60;

const DAY = 86_400_000;

/**
 * The requests that were sent, by day: what was asked and how it went. Pressed, one is
 * opened again where it was written.
 *
 * @returns past requests
 */
export const PastRequests = () => {
	const app = useAppTexts();
	const texts = app.http.panel;
	const { locale } = useLocale();
	const dialogs = useDialogs();
	const [past, setPast] = useAtom(pastRequestsAtom);
	const load = useSetAtom(loadApiFileAtom);
	const openRequests = useSetAtom(openRequestsAtom);
	const [count, setCount] = useState(PART);
	const today = new Date().setHours(0, 0, 0, 0);
	const dayName = (day: number) =>
		day === today
			? texts.today
			: Math.round((today - day) / DAY) === 1
				? texts.yesterday
				: new Date(day).toLocaleDateString(locale, {
						day: 'numeric',
						month: 'long',
						weekday: 'long',
					});

	const open = async ({ name, path }: PastRequest) => {
		const file = await load(path);
		const index = parseHttpFile(file.text).requests.findIndex(
			(one) => one.name === name,
		);

		if (index === -1)
			return void toast(texts.pastGone(name, nameOf(path)), {
				tone: 'warning',
			});

		void openRequests({ index, path });
	};
	const clear = async () => {
		if (
			await dialogs.confirm({
				confirmLabel: texts.pastClear,
				message: texts.pastClearMessage,
				icon: 'trash',
				title: texts.pastClearTitle,
				tone: 'danger',
			})
		)
			setPast([]);
	};

	if (past.length === 0)
		return <p className={styles.note}>{texts.pastNone}</p>;

	return (
		<div className={styles.view}>
			<div className={styles.past}>
				{byDay(past.slice(0, count)).map(({ day, requests }) => (
					<section aria-label={dayName(day)} key={day}>
						<h3>{dayName(day)}</h3>
						<ul>
							{requests.map((one) => (
								<li key={one.id}>
									<button
										className={styles.pastRow}
										onClick={() => void open(one)}
										onContextMenu={(event) => {
											event.stopPropagation();
											showMenu(event, [
												{
													id: 'address',
													icon: MENU_ICONS.copyLink,
													label: texts.copyAddress,
													onSelect: () =>
														void navigator.clipboard.writeText(
															one.url,
														),
												},
												{
													id: 'remove',
													icon: MENU_ICONS.remove,
													label: texts.pastRemove,
													tone: 'danger',
													onSelect: () =>
														setPast(
															past.filter(
																({ id }) =>
																	id !==
																	one.id,
															),
														),
												},
											]);
										}}
										title={`${one.url}\n${nameOf(one.path)}`}
										type='button'
									>
										<span
											className={styles.method}
											data-method={one.method}
										>
											{methodLabel(one.method)}
										</span>
										<span className={styles.cut}>
											{one.name}
										</span>
										<span
											className={styles.code}
											data-tone={
												one.status === null
													? 'danger'
													: statusTone(one.status)
											}
										>
											{one.status ?? '—'}
										</span>
										<time>
											{new Date(
												one.at,
											).toLocaleTimeString(locale, {
												hour: '2-digit',
												minute: '2-digit',
											})}
										</time>
									</button>
								</li>
							))}
						</ul>
					</section>
				))}
				{past.length > count ? (
					<MoreRow
						count={count}
						onMore={() => setCount(count + PART)}
					/>
				) : (
					past.length >= PAST_SIZE && (
						<p className={styles.note}>
							{texts.pastLimit(PAST_SIZE)}
						</p>
					)
				)}
			</div>
			<Button
				className={styles.clear}
				icon='trash'
				onClick={() => void clear()}
				size='sm'
				variant='ghost'
			>
				{texts.pastClear}
			</Button>
		</div>
	);
};
