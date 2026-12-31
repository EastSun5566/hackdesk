/// <reference types="vite/client" />

import type { HackDeskElectronAPI } from './lib/electron-api';

declare global {
  interface Window {
    hackdeskAPI?: HackDeskElectronAPI;
    hackdeskPopupAPI?: import('./lib/electron-api').HackDeskPopupAPI;
    hackdeskPresentationAPI?: import('./lib/electron-api').HackDeskPresentationAPI;
  }
}
