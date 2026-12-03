import type { PluginListenerHandle } from '@capacitor/core';

export interface PardaisPipPlugin {
  setEnabled(options: { enabled: boolean }): Promise<void>;
  enter(): Promise<{ entered: boolean }>;
  addListener(eventName: 'pipModeChanged', listenerFunc: (event: { isInPictureInPictureMode: boolean }) => void): Promise<PluginListenerHandle>;
}
