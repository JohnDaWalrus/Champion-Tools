import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './index.css';
import './theme.css';
import './theme.gen.css';
import { applyPrefs, loadPrefs } from './shared/uiPrefs';

applyPrefs(loadPrefs()); // before first paint, so the chosen theme never flashes
import { registerServiceWorker } from './shared/sw-register';

createRoot(document.getElementById('root')!).render(<React.StrictMode><App /></React.StrictMode>);
registerServiceWorker();
