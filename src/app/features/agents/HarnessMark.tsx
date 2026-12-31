import { AnyIcon } from '#libs/ui-core';
import { useAtomValue } from 'jotai';
import { type Harness } from '../../ipc/ipc.model.ts';
import { configAtom } from '../../store/config.store.ts';
import { harnessIcon } from './agents.model.ts';
import { AgentAvatar } from './avatar/AgentAvatar.tsx';
import { figureFor } from './avatar/avatar.model.ts';

export interface HarnessMarkProps {
	harness: Pick<Harness, 'avatar' | 'icon' | 'id' | 'mark' | 'name'>;
	size?: 20 | 32;
}

/**
 * What a harness is told by in a list: its icon, or the avatar of its
 * agents, as it was chosen. It only decorates: the name of the harness is beside it.
 *
 * @param props - harness mark props
 *
 * @returns harness mark
 */
export const HarnessMark = ({ harness, size = 20 }: HarnessMarkProps) => {
	const icon = harnessIcon(harness);

	return icon ? (
		<AnyIcon
			name={icon}
			usual='bot'
			// as much room as an avatar takes, drawn a little smaller
			style={{
				blockSize: size,
				flex: 'none',
				inlineSize: size,
				padding: size * 0.06,
			}}
		/>
	) : (
		<AgentAvatar
			figure={figureFor(harness.avatar, harness.name)}
			mood='idle'
			size={size}
		/>
	);
};
