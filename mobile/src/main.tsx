// mobile/src/main.tsx
import './styles.css';
import { createRoot } from 'react-dom/client';
import RootRouter from './RootRouter';
import { registerServiceWorker } from './lib/push';

registerServiceWorker();

createRoot(document.getElementById('root')!).render(<RootRouter />);
