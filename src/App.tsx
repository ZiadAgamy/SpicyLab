import { useCallback, useEffect, useRef, useState } from "react";
import * as api from "./lib/api";
import type { EngineStatus, TransportState } from "./lib/api";
import TopBar from "./components/TopBar";
import Transport from "./components/Transport";
import TrackHeaders from "./components/TrackHeaders";
import Arrangement from "./components/Arrangement";
import BottomDock from "./components/BottomDock";
import StatusBar from "./components/StatusBar";

export const BARS_SHOWN = 16;

export default function App() {
  const [status, setStatus] = useState<EngineStatus | null>(null);
  const [transport, setTransport] = useState<TransportState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [meterDb, setMeterDb] = useState(-60);
  const meterRef = useRef(-60);

  useEffect(() => {
    let alive = true;
    api
      .engineStatus()
      .then((next) => {
        if (alive) {
          setStatus(next);
          setError(null);
        }
      })
      .catch((e) => alive && setError(String(e)));
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    let alive = true;
    let timer = 0;

    const tick = async () => {
      try {
        const next = await api.transportState();
        if (!alive) return;
        setTransport(next);
        setError(null);

        // Peak meter with a slow fall, the way a real meter reads.
        const level = next.peak > 0 ? next.peak_db : -60;
        const fallen = meterRef.current - 1.2;
        const value = Math.max(level, fallen, -60);
        meterRef.current = value;
        setMeterDb(value);
      } catch (e) {
        if (alive) setError(String(e));
      }
    };

    tick();
    timer = window.setInterval(tick, 33);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, []);

  const onPlay = useCallback(async () => {
    try {
      setTransport(await api.play());
      setError(null);
    } catch (e) {
      setError(String(e));
    }
  }, []);

  const onStop = useCallback(async () => {
    try {
      setTransport(await api.stop());
      setError(null);
    } catch (e) {
      setError(String(e));
    }
  }, []);

  const onTempo = useCallback(async (bpm: number) => {
    try {
      setTransport(await api.setTempo(bpm));
      setError(null);
    } catch (e) {
      setError(String(e));
    }
  }, []);

  const onToggleTestTone = useCallback(async () => {
    try {
      const current = transport?.test_tone ?? false;
      setTransport(await api.setTestTone(!current));
      setError(null);
    } catch (e) {
      setError(String(e));
    }
  }, [transport?.test_tone]);

  return (
    <div className="app">
      <TopBar />
      <Transport
        transport={transport}
        meterDb={meterDb}
        onPlay={onPlay}
        onStop={onStop}
        onTempo={onTempo}
      />
      <main className="main">
        <TrackHeaders />
        <Arrangement transport={transport} bars={BARS_SHOWN} />
      </main>
      <BottomDock />
      <StatusBar
        status={status}
        error={error}
        testTone={transport?.test_tone ?? false}
        onToggleTestTone={onToggleTestTone}
      />
    </div>
  );
}
