import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { primeAudio } from './util';
import './styles.css';

primeAudio();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
