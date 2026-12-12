// The launcher page's only link to the launcher (electron/launcher.js): eight requests and one event,
// no Node.js in the page. The main process checks the sender and every argument again.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('launcher', {
	state: () => ipcRenderer.invoke('launcher:state'),
	start: (id, demo = false) => ipcRenderer.invoke('launcher:start', String(id), demo === true),
	stop: () => ipcRenderer.invoke('launcher:stop'),
	folder: (id) => ipcRenderer.invoke('launcher:folder', String(id)),
	hallways: () => ipcRenderer.invoke('launcher:hallways'),
	saveHallways: (list) => ipcRenderer.invoke('launcher:saveHallways', list),
	portal: () => ipcRenderer.invoke('launcher:portal'),
	savePortal: (portal) => ipcRenderer.invoke('launcher:savePortal', portal),
	onState: (fn) => {
		ipcRenderer.on('launcher:state', (_e, state) => fn(state));
	},
});
