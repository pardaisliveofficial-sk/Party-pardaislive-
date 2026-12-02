import AgoraRTC, {
  type IAgoraRTCClient,
  type IMicrophoneAudioTrack,
  type IBufferSourceAudioTrack,
  type DeviceInfo,
} from 'agora-rtc-sdk-ng';

let configured = false;

export function getConfiguredAgoraRTC() {
  if (!configured) {
    configured = true;
    try {
      AgoraRTC.disableLogUpload();
      AgoraRTC.setLogLevel(4);
    } catch {
      // Ignore if SDK runtime does not expose log controls
    }
  }
  return AgoraRTC;
}

export function createLiveAgoraClient(): IAgoraRTCClient {
  const sdk = getConfiguredAgoraRTC();
  return sdk.createClient({ mode: 'live', codec: 'vp8' });
}

/**
 * Creates a production microphone track with hardware/software echo cancellation,
 * noise suppression, and auto gain control to prevent feedback/echo in voice rooms.
 */
export async function createProductionMicTrack(deviceId?: string): Promise<IMicrophoneAudioTrack> {
  const sdk = getConfiguredAgoraRTC();
  try {
    return await sdk.createMicrophoneAudioTrack({
      AEC: true,
      ANS: true,
      AGC: true,
      encoderConfig: 'speech_standard',
      ...(deviceId ? { microphoneId: deviceId } : {}),
    });
  } catch {
    return await sdk.createMicrophoneAudioTrack(deviceId ? { microphoneId: deviceId } : undefined);
  }
}

/**
 * Publishes a shared party-room music track over Agora RTC alongside the speaker's microphone,
 * so the host, seated guests, and all viewers hear clear balanced music while voice continues.
 * Supports both local audio Files and CORS-accessible HTTPS audio URLs.
 */
export async function startSharedRtcMusicTrack(
  client: IAgoraRTCClient | null,
  source: string | File,
  volume = 45,
  loop = false,
): Promise<IBufferSourceAudioTrack | null> {
  if (!client || client.connectionState !== 'CONNECTED') return null;
  const sdk = getConfiguredAgoraRTC();
  try {
    const track = await sdk.createBufferSourceAudioTrack({ source });
    track.setVolume(Math.max(10, Math.min(100, volume)));
    track.startProcessAudioBuffer({ loop });
    await client.publish([track]);
    try {
      track.play();
    } catch {
      // Local preview play may be blocked until gesture; remote stream still publishes
    }
    return track;
  } catch {
    return null;
  }
}

export async function stopSharedRtcMusicTrack(
  client: IAgoraRTCClient | null,
  track: IBufferSourceAudioTrack | null,
): Promise<void> {
  if (!track) return;
  try {
    track.stopProcessAudioBuffer();
  } catch {
    // Ignore
  }
  try {
    track.stop();
  } catch {
    // Ignore
  }
  try {
    if (client && client.connectionState === 'CONNECTED') {
      await client.unpublish([track]);
    }
  } catch {
    // Ignore unpublish races during teardown or handover
  }
  try {
    track.close();
  } catch {
    // Ignore
  }
}

/**
 * Subscribes to audio route / microphone hardware changes (Bluetooth, headset, USB mic)
 * and automatically switches the active microphone track cleanly when devices change.
 */
export function watchAudioDeviceRouteChanges(
  getActiveMic: () => IMicrophoneAudioTrack | null,
  onRouteChanged?: (label: string) => void,
): () => void {
  const sdk = getConfiguredAgoraRTC();
  let active = true;

  const prevHandler = sdk.onMicrophoneChanged;
  sdk.onMicrophoneChanged = async (changedDevice: DeviceInfo) => {
    if (!active) return;
    const mic = getActiveMic();
    if (!mic) return;
    try {
      if (changedDevice.state === 'ACTIVE' && changedDevice.device?.deviceId) {
        await mic.setDevice(changedDevice.device.deviceId);
        onRouteChanged?.(changedDevice.device.label || 'Audio device switched');
      } else if (changedDevice.state === 'INACTIVE') {
        const mics = await sdk.getMicrophones();
        if (mics.length > 0 && mics[0].deviceId) {
          await mic.setDevice(mics[0].deviceId);
          onRouteChanged?.(mics[0].label || 'Default microphone');
        }
      }
    } catch {
      // Ignore transient route-switch errors on unsupported browsers
    }
  };

  const handleBrowserDeviceChange = () => {
    if (!active) return;
    const mic = getActiveMic();
    if (!mic) return;
    void sdk
      .getMicrophones()
      .then((mics) => {
        if (!active || !mics.length) return;
        const currentId = mic.getTrackLabel?.() || '';
        const stillExists = mics.some((m) => m.label === currentId);
        if (!stillExists && mics[0]?.deviceId) {
          return mic.setDevice(mics[0].deviceId);
        }
        return undefined;
      })
      .catch(() => undefined);
  };

  if (typeof navigator !== 'undefined' && navigator.mediaDevices?.addEventListener) {
    navigator.mediaDevices.addEventListener('devicechange', handleBrowserDeviceChange);
  }

  return () => {
    active = false;
    if (sdk.onMicrophoneChanged !== prevHandler) {
      sdk.onMicrophoneChanged = prevHandler;
    }
    if (typeof navigator !== 'undefined' && navigator.mediaDevices?.removeEventListener) {
      navigator.mediaDevices.removeEventListener('devicechange', handleBrowserDeviceChange);
    }
  };
}

export async function safeLeaveAgoraClient(client: IAgoraRTCClient | null): Promise<void> {
  if (!client) return;
  try {
    client.removeAllListeners();
  } catch {
    // Ignore listener cleanup errors
  }
  try {
    if (client.connectionState && client.connectionState !== 'DISCONNECTED') {
      await client.leave();
    }
  } catch {
    // Suppress benign WS_ABORT / teardown races when leaving an active or connecting channel
  }
}
