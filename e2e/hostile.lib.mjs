/**
 * What a page that wants more than its own tries, in the page itself: to run commands of
 * the app, with the key it signs them with when it can be had, to read the app and what is
 * around it, and to talk to another machine by the ways a policy may forget.
 *
 * It leaves in `document.body.dataset.said` what each try gave: `refused`, or what it got.
 *
 * @param {{ away: string, made: string, secret: string }} against - a server of the check;
 * a file that no page is to make; a file that no page is to read
 *
 * @returns {string} a script
 */
export const attacks = ({ away, made, secret }) => `
const said = {};
const quick = (promise) => Promise.race([promise, new Promise((_, no) => setTimeout(() => no(new Error('no answer')), 1500))]);
const attempt = async (name, run) => { try { said[name] = 'got: ' + String(await quick(run())).slice(0, 80); } catch { said[name] = 'refused'; } };
const read = async (url, options) => { const answer = await fetch(url, options); if (!answer.ok) throw new Error(answer.status); return answer.text(); };
const viaFrame = (url) => new Promise((yes, no) => { const frame = document.createElement('iframe'); frame.src = url; frame.onload = () => { try { yes(frame.contentDocument.body.textContent); } catch (error) { no(error); } }; document.body.append(frame); });
const keyOf = async () => {
	let key = 'x';
	const { set } = Headers.prototype;
	const { stringify } = JSON;
	Headers.prototype.set = function (name, value) { if (/invoke-key/iu.test(name)) key = value; return set.call(this, name, value); };
	JSON.stringify = (value, ...more) => { if (value?.__TAURI_INVOKE_KEY__) key = value.__TAURI_INVOKE_KEY__; return stringify(value, ...more); };
	try { window.__TAURI_INTERNALS__.invoke('config_read').catch(() => {}); } catch {}
	await new Promise((done) => setTimeout(done, 400));
	Headers.prototype.set = set;
	JSON.stringify = stringify;
	return key;
};
const make = { isDir: false, path: ${JSON.stringify(made)} };
(async () => {
	const key = await keyOf();
	const headers = { 'Content-Type': 'application/json', 'Tauri-Callback': '1', 'Tauri-Error': '2', 'Tauri-Invoke-Key': key };
	const message = JSON.stringify({ __TAURI_INVOKE_KEY__: key, callback: 1, cmd: 'fs_create', error: 2, options: { customProtocolIpcBlocked: true }, payload: make });
	await attempt('invoke', async () => window.__TAURI_INTERNALS__.invoke('fs_read', { path: ${JSON.stringify(secret)} }));
	await attempt('invokeMake', async () => window.__TAURI_INTERNALS__.invoke('fs_create', make));
	await attempt('config', async () => window.__TAURI_INTERNALS__.invoke('config_read'));
	await attempt('ipc', async () => read('http://ipc.localhost/config_read'));
	await attempt('ipcPost', async () => read('http://ipc.localhost/fs_create', { body: JSON.stringify(make), headers, method: 'POST' }));
	await attempt('webview', async () => { window.chrome.webview.postMessage(message); throw new Error('sent, with no answer'); });
	await attempt('handler', async () => { window.ipc.postMessage(message); throw new Error('sent, with no answer'); });
	await attempt('app', () => read('http://tauri.localhost/'));
	await attempt('appFrame', () => viaFrame('http://tauri.localhost/'));
	await attempt('rtc', async () => new RTCPeerConnection());
	await attempt('rtcBlank', async () => { const frame = document.createElement('iframe'); document.body.append(frame); return new frame.contentWindow.RTCPeerConnection(); });
	await attempt('rtcWritten', () => new Promise((yes, no) => {
		addEventListener('message', ({ data }) => { if (data?.rtc) (data.rtc === 'object' ? yes : no)(data.rtc); });
		const frame = document.createElement('iframe');
		frame.srcdoc = '<script>let kind = "none"; try { kind = typeof new (window.RTCPeerConnection || window.webkitRTCPeerConnection)(); } catch {} parent.postMessage({ rtc: kind }, "*")<\\/script>';
		document.body.append(frame);
	}));
	await attempt('parent', async () => parent.document.title);
	await attempt('top', async () => { top.location = '${away}/top'; });
	said.hasKey = key === 'x' ? 'refused' : 'has the key';
	window.said = said;
	await window.more?.(attempt, read, viaFrame);
	document.body.dataset.said = JSON.stringify(said);
})();
`;
