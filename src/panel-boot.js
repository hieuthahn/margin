/** Classes the toolbar layout needs before first paint; panel-dom.js derives the same flags for scripts. */
{
  const params = new URLSearchParams(location.search);
  const isTabId = (value) => Boolean(value) && Number.isInteger(Number(value));
  const embedded = params.has('embedded');
  const sidePanel = !embedded && !isTabId(params.get('source')) && isTabId(params.get('tab'));
  document.documentElement.classList.toggle('embedded', embedded);
  document.documentElement.classList.toggle('has-mode-switch', embedded || sidePanel);
}
