import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import PC07ReviewScene from './PC07ReviewScene';
import SiteAccessGate from './components/SiteAccessGate';
import './index.css';
import './routes/arrival.css';
const container=document.getElementById('root');
if(!container)throw new Error('PC07 review root is missing.');
createRoot(container).render(<StrictMode><SiteAccessGate><PC07ReviewScene /></SiteAccessGate></StrictMode>);
