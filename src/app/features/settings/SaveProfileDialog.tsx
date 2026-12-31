import { toast } from '#libs/ui-core';
import { useAtom } from 'jotai';
import { useAppTexts } from '../../i18n/texts.hook.ts';
import { savingProfileAtom } from './profile-save.store.ts';
import { ProfileDialog } from './ProfileDialog.tsx';

/**
 * The form a terminal is saved as a profile with: the one of a profile, filled with
 * what the terminal runs, where it is and the look of its tab.
 *
 * @returns save profile dialog
 */
export const SaveProfileDialog = () => {
	const texts = useAppTexts().profiles;
	const [saving, setSaving] = useAtom(savingProfileAtom);

	return (
		<ProfileDialog
			onClose={() => setSaving(null)}
			onSaved={({ label }) => toast(texts.saved(label))}
			profile={saving}
			title={texts.saveTitle}
		/>
	);
};
