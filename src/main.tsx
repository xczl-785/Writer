import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import App from './app/App';
import { configureLocalePreferenceAdapter, initLocale } from './shared/i18n';
import { useSettingsStore } from './domains/settings/state/settingsStore';
import { registerWorkspaceConfirmDialogHandler } from './domains/workspace/services/workspaceActions';
import { showConfirmDialog } from './ui/components/Dialog';

configureLocalePreferenceAdapter({
  get: () => useSettingsStore.getState().localePreference,
  set: (preference) =>
    useSettingsStore.getState().setLocalePreference(preference),
});
registerWorkspaceConfirmDialogHandler(showConfirmDialog);
initLocale();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
