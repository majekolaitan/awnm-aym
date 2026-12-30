import { render } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { registerSW } from 'virtual:pwa-register';
import './styles/tokens.css';
import './styles/base.css';
import { App } from './App';

function Root() {
  const [updateReady, setUpdateReady] = useState(false);
  const [updateFn, setUpdateFn] = useState<(() => void) | null>(null);

  useEffect(() => {
    const updateSW = registerSW({
      immediate: true,
      onNeedRefresh() {
        setUpdateReady(true);
        setUpdateFn(() => () => {
          void updateSW(true);
        });
      },
    });
  }, []);

  return (
    <App
      updateReady={updateReady}
      applyUpdate={() => {
        if (updateFn) updateFn();
        else window.location.reload();
      }}
    />
  );
}

const rootEl = document.getElementById('app');
if (rootEl) {
  render(<Root />, rootEl);
}
