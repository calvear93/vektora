import { Icon } from '#libs/ui-core';
import { useAtomValue } from 'jotai';
import {
	type CSSProperties,
	Fragment,
	type ReactNode,
	useEffect,
	useRef,
} from 'react';
import { type SuggestConfig } from '../../ipc/ipc.model.ts';
import { configOf } from '../../store/config.store.ts';
import { FileIcon } from '../file-icon/FileIcon.tsx';
import { hasPanel, KINDS, type SuggestItem } from './suggest.model.ts';
import { suggestLook } from './suggest-look.ts';
import styles from './Suggest.module.css';

/** A name with the part that was written told apart. */
const Name = ({ item, word }: { item: SuggestItem; word: string }) => {
	const { name, sign } = item;
	// of a path, once in its folder
	const cut = Math.max(word.lastIndexOf('/'), word.lastIndexOf('\\')) + 1;
	const wanted = word.slice(cut).toLowerCase();
	const near = wanted ? name.toLowerCase().indexOf(wanted, cut) : -1;
	const at = near === -1 && wanted ? name.toLowerCase().indexOf(wanted) : near;

	return (
		<span className={styles.name}>
			{at === -1 ? (
				name
			) : (
				<Fragment>
					{name.slice(0, at)}
					<b>{name.slice(at, at + wanted.length)}</b>
					{name.slice(at + wanted.length)}
				</Fragment>
			)}
			{sign && <span className={styles.sign}> {sign}</span>}
		</span>
	);
};

const Kind = ({ item: { kind, path } }: { item: SuggestItem }) => {
	const [icon, tone] = KINDS[kind];

	return path === undefined ? (
		<span className={styles.kind} data-kind={kind} data-tone={tone}>
			<Icon name={icon} />
		</span>
	) : (
		<span className={styles.kind} data-kind={kind} data-own=''>
			<FileIcon
				fallback='file'
				isFolder={kind === 'folder'}
				path={path.replace(/\/$/u, '')}
				size='xs'
			/>
		</span>
	);
};

export interface SuggestListProps {
	/** The one the keys would take. */
	at: number;
	items: readonly SuggestItem[];
	label: string;
	/** What is written of the name. */
	word: string;
	onTake: (at: number) => void;
	className?: string;
	/** The settings to follow instead of the ones that are applied: for a sample. */
	config?: SuggestConfig;
	/** Where it is, over the list. */
	crumb?: string;
	id?: string;
	/** Whether the person went into it: the arrows are of it. */
	isIn?: boolean;
	/** Whether it goes up from where it is put. */
	isOver?: boolean;
	/** What each key does, under the list. */
	keys?: ReactNode;
	onPoint?: (at: number) => void;
	style?: CSSProperties;
}

/**
 * What there is to go on with, as it looks in the whole app: each thing with the icon of
 * its kind, its name and where it is from, and a panel with more of the one that is chosen.
 * The keyboard stays where the person writes.
 *
 * @param props - suggest list props
 *
 * @returns suggest list
 */
export const SuggestList = ({
	at,
	className,
	config,
	crumb,
	id,
	isIn = false,
	isOver = false,
	items,
	keys,
	label,
	onPoint,
	onTake,
	style,
	word,
}: SuggestListProps) => {
	const applied = useAtomValue(configOf('suggest'))?.suggest;
	const look = config ?? applied;
	const current = useRef<HTMLButtonElement>(null);
	const chosen = items.at(at);

	useEffect(() => {
		current.current?.scrollIntoView?.({ block: 'nearest' });
	}, [at, items]);

	return (
		<div
			className={[styles.menu, suggestLook(look), className]
				.filter(Boolean)
				.join(' ')}
			data-over={isOver || undefined}
			data-suggest={look?.style ?? 'jetbrains'}
			style={style}
		>
			<div className={styles.list}>
				{crumb && (
					<div className={styles.crumb} data-suggest-crumb=''>
						<Icon name='folder-open' size='xs' />
						{crumb}
					</div>
				)}
				<div
					aria-label={label}
					className={styles.items}
					id={id}
					role='listbox'
				>
					{items.map((item, index) => (
						<Fragment key={item.id}>
							{item.group && item.group !== items[index - 1]?.group && (
								<div className={styles.group} role='presentation'>
									{item.group}
								</div>
							)}
							<button
								aria-selected={index === at}
								className={styles.item}
								data-in={(index === at && isIn) || undefined}
								id={id && `${id}-${index}`}
								onClick={() => onTake(index)}
								// the keyboard goes on where it is
								onMouseDown={(event) => event.preventDefault()}
								onPointerMove={() => {
									if (index !== at) onPoint?.(index);
								}}
								ref={index === at ? current : undefined}
								role='option'
								tabIndex={-1}
								type='button'
							>
								<Kind item={item} />
								<Name item={item} word={word} />
								<span className={styles.origin}>
									{item.origin ?? item.about}
								</span>
								{item.about && (
									<span className={styles.about}>{item.about}</span>
								)}
							</button>
						</Fragment>
					))}
				</div>
				{keys && (
					<div aria-hidden className={styles.keys}>
						{keys}
					</div>
				)}
			</div>
			{chosen && hasPanel(look, isIn) && (
				<div className={styles.detail} data-completion-detail=''>
					<b>{chosen.name}</b>
					{chosen.about && <p>{chosen.about}</p>}
					{chosen.sign && <code>{chosen.sign.trim()}</code>}
					{chosen.more && <p>{chosen.more}</p>}
					{chosen.origin && chosen.origin !== chosen.about && (
						<p>{chosen.origin}</p>
					)}
				</div>
			)}
		</div>
	);
};
