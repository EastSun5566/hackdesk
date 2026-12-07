import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter, HashRouter } from 'react-router';

import App from '@/App';
import { installCodeTheme } from '@/lib/code-themes';
import { getRuntimeEnvironment } from '@/lib/electron-api';
import { installInputModality } from '@/lib/input-modality';
import { applyScrollbarMode } from '@/lib/scrollbar-mode';
// Inter and Source Code Pro, bundled so the default faces look the same on every machine. Each file
// covers one script, so a window loads only the scripts it shows. OFL licenses: public/licenses.
import '@fontsource-variable/inter/wght.css';
import '@fontsource-variable/inter/wght-italic.css';
import '@fontsource-variable/source-code-pro/wght.css';
import '@fontsource-variable/source-code-pro/wght-italic.css';
import '@/styles.css';

const Router = getRuntimeEnvironment() === 'electron' ? HashRouter : BrowserRouter;

applyScrollbarMode();
installCodeTheme();
installInputModality();

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    <Router>
      <App />
    </Router>
  </React.StrictMode>,
);
