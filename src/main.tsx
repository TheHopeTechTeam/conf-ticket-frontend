import { createRoot } from 'react-dom/client';
import AppRouter from './Router';
import './style.scss';
import { initMonitoring } from './utils/monitoring';

initMonitoring();

createRoot(document.getElementById('root')!).render(<AppRouter />);
