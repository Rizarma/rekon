import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import App from './App';
import './styles.css';
import './views/home-sinyal.css';

const container = document.getElementById('root');
if (!container) {
  throw new Error('Elemen #root tidak ditemukan.');
}

createRoot(container).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
