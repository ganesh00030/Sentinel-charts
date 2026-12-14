import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { FirebaseProvider } from './contexts/FirebaseContext.tsx';
import { TooltipProvider } from '@/components/ui/tooltip';
import './index.css';

const EDITABLE_OR_SELECTABLE_SELECTOR =
  'input, textarea, [contenteditable="true"], [contenteditable=""], .select-text, .select-all';

function isEditableOrSelectableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return Boolean(target.closest(EDITABLE_OR_SELECTABLE_SELECTOR));
}

if (typeof document !== 'undefined') {
  document.addEventListener('selectstart', (e) => {
    if (!isEditableOrSelectableTarget(e.target)) {
      e.preventDefault();
    }
  });

  document.addEventListener('contextmenu', (e) => {
    if (e.defaultPrevented) return;
    if (isEditableOrSelectableTarget(e.target)) return;
    const isCoarsePointer =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(pointer: coarse)').matches;
    const pointerType = (e as MouseEvent & { pointerType?: string }).pointerType;
    if (pointerType === 'touch' || isCoarsePointer) {
      e.preventDefault();
    }
  });
}

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    <FirebaseProvider>
      <TooltipProvider delay={250}>
        <App />
      </TooltipProvider>
    </FirebaseProvider>
  </ErrorBoundary>
);
