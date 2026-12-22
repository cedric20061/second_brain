// entrypoints/newtab/main.tsx
import { createRoot } from 'react-dom/client';
import NewTab from './NewTab';

createRoot(document.getElementById('root')!).render(<NewTab />);
