import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import PC06ReviewScene from './PC06ReviewScene';
import SiteAccessGate from './components/SiteAccessGate';
import './index.css';
import './routes/arrival.css';

const container = document.getElementById('root');
if (!container) throw new Error('Review root #root is missing from pc06-review.html');

createRoot(container).render(
  <StrictMode>
    <SiteAccessGate>
      <PC06ReviewScene />
    </SiteAccessGate>
  </StrictMode>,
);
