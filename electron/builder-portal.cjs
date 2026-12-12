// electron-builder config of the LED portal app: the wall's config (package.json "build") with its
// own name, id and file names, and touchwallApp: 'portal' baked into its package.json (main.js). Its LED
// mode uses the hallway's webcam + MediaPipe (dist/hallway/mediapipe), so that folder stays in; the
// hallway page itself does not.
// A file, not -c flags on the command line: ${version} would be eaten by the Mac shell.
const { build } = require('../package.json');

module.exports = {
	...build,
	productName: 'TouchWall LED Portal',
	appId: 'com.ianbakeland.touchwall.portal',
	extraMetadata: { touchwallApp: 'portal' },
	files: build.files.filter((f) => f !== '!dist/hallway/**'),
	mac: {
		...build.mac,
		artifactName: 'TouchWall-LED-Portal-${version}-mac-${arch}.${ext}',
		// without it macOS refuses the camera to the app (LED mode, people walking through)
		extendInfo: { NSCameraUsageDescription: 'The LED portal sees people walking through it with the camera.' },
	},
	nsis: { ...build.nsis, artifactName: 'TouchWall-LED-Portal-Setup-${version}-win-${arch}.${ext}' },
};
