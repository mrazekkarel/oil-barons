// Lets the game be installed like an app, and played on this screen without a connection.
let offer = null, changed = () => {};

window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); offer = e; changed(); });
window.addEventListener('appinstalled', () => { offer = null; changed(); });

/** Calls fn whenever canInstall() may have changed. */
export const onInstallable = (fn) => { changed = fn; };
export const canInstall = () => Boolean(offer);
export async function install() {
  const mine = offer;
  offer = null;
  await mine?.prompt();
  changed();
}

const local = ['localhost', '127.0.0.1'].includes(window.location.hostname);
if ('serviceWorker' in navigator && (window.location.protocol === 'https:' || local)) {
  window.addEventListener('load', () => { navigator.serviceWorker.register(new URL('../../sw.js', import.meta.url)).catch(() => { /* The game works without it. */ }); });
}
