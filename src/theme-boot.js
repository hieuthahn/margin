{
  const root = document.documentElement;
  const apply = (theme) => {
    root.dataset.theme = theme === 'light' || theme === 'dark' ? theme : 'system';
  };
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.theme) {
      apply(changes.theme.newValue);
    }
  });
  chrome.storage.local.get('theme').then(({ theme }) => {
    if (!root.dataset.theme) {
      apply(theme);
    }
  });
}
