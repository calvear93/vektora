import { TitleTooltips, UiProvider } from '#libs/ui-core';
import { createHashRouter, RouterProvider } from 'react-router';
import { AppFailed } from './features/workspace/PaneBoundary.tsx';
import { WorkspaceView } from './features/workspace/WorkspaceView.tsx';
import { AppLayout } from './layout/AppLayout.tsx';
import './styles/app.css';

// a hash router: the app is served from a file-like origin, with no server to answer
// a path
const router = createHashRouter([
	{
		children: [{ Component: WorkspaceView, index: true }],
		Component: AppLayout,
		ErrorBoundary: AppFailed,
		path: '/',
	},
]);

/**
 * The app: the UI kit around its routes.
 *
 * @returns app
 */
export const App = () => (
	<UiProvider toasts='bottom-right'>
		<RouterProvider router={router} />
		<TitleTooltips />
	</UiProvider>
);
