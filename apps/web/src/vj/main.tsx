/** Entry point for the mobile VJ remote page (`/vj`). */

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { VjApp } from './App';
import { VjClient } from './client';
import './styles.css';

const client = new VjClient();
client.start();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <VjApp client={client} />
  </StrictMode>,
);
