import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import { ErrorBoundary } from './ErrorBoundary.tsx';
import { AppFeedbackOverlay } from './components/AppFeedbackOverlay.tsx';
import { DataService } from './services/dataService.ts';
import './index.css';

DataService.installGlobalErrorMonitoring();

if ('serviceWorker' in navigator && window.location.protocol.startsWith('http')) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(err => {
      console.warn('[SW] Registration failed:', err);
    });
  });
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
      <AppFeedbackOverlay />
    </ErrorBoundary>
  </StrictMode>,
);
