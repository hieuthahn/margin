export const EN_ERRORS = Object.freeze({
    'error.badKey': 'The API key is wrong or belongs to another service (HTTP 401).',
    'error.notFound': 'Not found (HTTP 404). Check the base URL (it usually ends in /v1) and the model name.',
    'error.rateLimited': 'Out of quota or sending too fast (HTTP 429). Wait a moment, or pick another model or service.',
    'error.providerRemoved': 'This provider was removed from settings.',
    'error.noProvider': 'No enabled provider has a model for this task. Open Settings to add or enable one.',
    'error.noAnswer': 'No provider answered.',
    'error.hostMissing': 'The native host is not installed. Run bash native-host/install.sh in the extension folder and reload the extension, or add an API provider in Settings.',
    'claim.readOnly': 'Another panel is writing this chat.',
    'claim.continue': 'Continue here',
    'claim.waiting': 'Waiting for the other panel to finish…',
    'claim.conflict': 'This chat changed elsewhere, so the last change here was not saved. Showing the saved version.',
    'error.providerBusy': 'The provider is overloaded (HTTP {status}). Try again in a few minutes, or pick another model.',
});
