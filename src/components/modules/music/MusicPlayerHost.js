import { createContext, lazy, Suspense, useContext } from "react";

const MusicPlayerModule = lazy(() => import("./MusicPlayerModule"));
const MusicServicesContext = createContext(null);

// The toolbar window and the dashboard card share one playback session.
// Each place renders its own player so the dashboard card stays in the
// board's drag tree.
export function MusicPlayerProvider({
  children,
  deviceOnline,
  controlWs,
  globalConfig,
  onMusicPlaybackChange,
}) {
  return (
    <MusicServicesContext.Provider
      value={{ deviceOnline, controlWs, globalConfig, onMusicPlaybackChange }}
    >
      {children}
    </MusicServicesContext.Provider>
  );
}

export function MusicPlayerSlot({ panel = false, config, onUpdate, onDelete }) {
  const services = useContext(MusicServicesContext);
  if (!services) return null;
  return (
    <Suspense fallback={null}>
      <MusicPlayerModule
        panel={panel}
        config={config}
        globalConfig={services.globalConfig}
        onUpdate={onUpdate}
        onDelete={onDelete}
        deviceOnline={services.deviceOnline}
        controlWs={services.controlWs}
        onMusicPlaybackChange={services.onMusicPlaybackChange}
      />
    </Suspense>
  );
}
