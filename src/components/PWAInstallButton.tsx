import { useEffect, useState } from 'react';
import { Download, Share, X } from 'lucide-react';
import { Capacitor } from '@capacitor/core';

interface BeforeInstallPromptEvent extends Event {
  readonly platforms: string[];
  readonly userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
  prompt(): Promise<void>;
}

export function PWAInstallButton({ compact = false }: { compact?: boolean }) {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState(false);
  const [isIos, setIsIos] = useState(false);
  const [showIosGuide, setShowIosGuide] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (Capacitor.isNativePlatform()) {
      setIsInstalled(true);
      return;
    }

    const standalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as Navigator & { standalone?: boolean }).standalone === true;
    if (standalone) {
      setIsInstalled(true);
      return;
    }

    const iosDevice =
      /iphone|ipad|ipod/i.test(window.navigator.userAgent) &&
      !(window as unknown as { MSStream?: unknown }).MSStream;
    setIsIos(iosDevice);

    const handleBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };
    const handleInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
      setShowIosGuide(false);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstall);
    window.addEventListener('appinstalled', handleInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstall);
      window.removeEventListener('appinstalled', handleInstalled);
    };
  }, []);

  if (isInstalled || (!deferredPrompt && !isIos)) return null;

  const handleInstallClick = async () => {
    if (deferredPrompt) {
      await deferredPrompt.prompt();
      const { outcome } = await deferredPrompt.userChoice;
      if (outcome === 'accepted') {
        setIsInstalled(true);
      }
      setDeferredPrompt(null);
      return;
    }
    if (isIos) {
      setShowIosGuide((v) => !v);
    }
  };

  return (
    <div className="relative shrink-0">
      <button
        type="button"
        onClick={() => void handleInstallClick()}
        aria-label="Install Sentinel Chart Terminal App"
        title="Install Sentinel Chart Terminal App"
        className={`inline-flex items-center gap-1.5 rounded border border-[#00e0ff]/35 bg-[#00e0ff]/10 text-[#00e0ff] hover:bg-[#00e0ff]/20 transition-colors cursor-pointer whitespace-nowrap ${
          compact ? 'px-2 py-1 text-[11px] font-semibold' : 'px-2.5 py-1.5 text-xs font-semibold'
        }`}
      >
        {isIos && !deferredPrompt ? (
          <Share className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        ) : (
          <Download className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        )}
        <span className={compact ? 'hidden sm:inline' : ''}>Install App</span>
      </button>

      {showIosGuide && (
        <div
          role="dialog"
          aria-label="Install on iOS"
          className="absolute right-0 top-full mt-2 w-64 rounded-lg border border-[#1e293b] bg-[#0c1326] p-3 text-xs text-[#e6eefc] shadow-2xl z-50"
        >
          <div className="flex items-center justify-between mb-1.5">
            <span className="font-semibold text-[#00e0ff]">Install Sentinel Chart Terminal</span>
            <button
              type="button"
              onClick={() => setShowIosGuide(false)}
              aria-label="Close install instructions"
              className="p-0.5 text-[#93a7c8] hover:text-white cursor-pointer"
            >
              <X className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>
          <p className="text-[11px] leading-relaxed text-[#93a7c8]">
            Tap the <strong className="text-white">Share</strong> button in Safari, then choose{' '}
            <strong className="text-white">Add to Home Screen</strong>.
          </p>
        </div>
      )}
    </div>
  );
}
