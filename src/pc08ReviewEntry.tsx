import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import PC08ReviewScene from './PC08ReviewScene';
import SiteAccessGate from './components/SiteAccessGate';
import './index.css';
import './routes/arrival.css';

const container = document.getElementById('root');
if (!container) throw new Error('PC08 review root is missing.');
createRoot(container).render(<StrictMode><SiteAccessGate><PC08ReviewScene /></SiteAccessGate></StrictMode>);
