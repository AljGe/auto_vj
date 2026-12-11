/** Entry point for the guest party page (`/play`). */

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { PlayApp } from './App';
import { CrowdClient } from './client';
import './styles.css';

const client = new CrowdClient();
client.start();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <PlayApp client={client} />
  </StrictMode>,
);
