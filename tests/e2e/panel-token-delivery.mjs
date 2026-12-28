/**
 * Hand a framed panel the token a test put in its address, over the message the overlay uses. Runs in every frame before its scripts.
 */
export function deliverPanelToken () {
  const token = new URLSearchParams(location.search).get('token');
  if (window.parent === window || !location.protocol.endsWith('-extension:') || !location.pathname.endsWith('/panel.html') || token === null) {
    return;
  }
  const send = () => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => clearInterval(timer);
    window.dispatchEvent(new MessageEvent('message', { data: { type: 'margin:port', token }, source: window.parent, ports: [port2] }));
  };
  const timer = setInterval(send, 20);
  setTimeout(() => clearInterval(timer), 15000);
}
