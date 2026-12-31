import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { loadAppTexts } from './app/i18n/texts.hook.ts';
import { prepareIpc } from './app/ipc/ipc.ts';
import { paceAnimations } from './app/motion/pace.ts';

// the texts of the language in use, and not the ones of the other
await Promise.all([prepareIpc(), loadAppTexts()]);

// after the bridge: some of its modules ask it something as they are read
const { App } = await import('./app/App.tsx');

// the page of the app is not one to be loaded again, or gone back from: what is open would
// be lost. While it is built it is
if (import.meta.env.PROD)
	window.addEventListener('keydown', (event) => {
		const { altKey, ctrlKey, key, metaKey } = event;

		if (
			key === 'F5' ||
			((ctrlKey || metaKey) && key.toLowerCase() === 'r') ||
			(altKey && /^(?:Arrow(?:Left|Right)|Home)$/u.test(key))
		)
			event.preventDefault();
	});

paceAnimations();

createRoot(document.getElementById('app')!).render(
	<StrictMode>
		<App />
	</StrictMode>,
);
