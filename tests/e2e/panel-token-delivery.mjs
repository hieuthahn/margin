/**
 * Send a panel frame the token a test put in its address, the way the overlay does, until the panel answers. Runs in the page that holds the frame.
 * @param {HTMLIFrameElement} frame
 */
export function sendPanelToken (frame) {
  const { protocol, pathname, searchParams } = new URL(frame.src || 'about:blank');
  if (!protocol.endsWith('-extension:') || pathname !== '/panel.html' || !searchParams.has('token')) {
    return;
  }
  let tries = 0;
  const offer = () => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => clearInterval(timer);
    frame.contentWindow?.postMessage({ type: 'margin:port', token: searchParams.get('token') }, '*', [port2]);
    tries += 1;
    if (tries === 20) {
      clearInterval(timer);
    }
  };
  const timer = setInterval(offer, 250);
  offer();
}

/** Page script that sends each panel frame its token whenever the frame loads. */
export const deliverPanelTokens = `${sendPanelToken}
document.addEventListener('load', ({ target }) => { if (target?.localName === 'iframe') { sendPanelToken(target); } }, true);`;
