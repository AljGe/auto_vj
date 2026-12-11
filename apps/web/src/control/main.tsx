import { createRoot } from 'react-dom/client';
import { App } from './App';
import { ControlEngine } from './engine';
import './styles.css';

const engine = new ControlEngine();
const root = document.getElementById('root');
if (root) createRoot(root).render(<App engine={engine} />);
void engine.start();
window.addEventListener('pagehide', (event) => {
  // A page going into the back/forward cache comes back as it was.
  if (!event.persisted) engine.dispose();
});

if (new URLSearchParams(window.location.search).get('demo') === '1') {
  const unsubscribe = engine.store.subscribe(() => {
    if (!engine.store.get().ready) return;
    unsubscribe();
    engine.startDemo();
  });
}

declare global {
  interface Window {
    autovj?: ControlEngine;
  }
}
window.autovj = engine;
