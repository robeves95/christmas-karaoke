import { createRoot } from 'react-dom/client';
import '../shared/base.css';
import './sing.css';
import { Sing } from './Sing.tsx';

createRoot(document.getElementById('root')!).render(<Sing />);
