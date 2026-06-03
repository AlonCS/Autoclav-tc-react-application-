import { useState, useEffect, useRef, useCallback } from 'react';

const WS_URL = 'ws://localhost:5001';

/**
 * Hook that connects to the Express WebSocket server
 * and receives live autoclave data from MQTT.
 *
 * Returns:
 *   liveData    - { "1": { tcs: { "1": { temperature, timestamp }, ... }, pressure, vacuum, status } }
 *   connected   - boolean, true when WebSocket is open
 *   lastUpdate  - timestamp of most recent message
 */
export function useLiveData() {
  const [liveData, setLiveData] = useState({});
  const [connected, setConnected] = useState(false);
  const [lastUpdate, setLastUpdate] = useState(null);
  const ws = useRef(null);
  const reconnectTimeout = useRef(null);

  const connect = useCallback(() => {
    if (ws.current?.readyState === WebSocket.OPEN) return;

    ws.current = new WebSocket(WS_URL);

    ws.current.onopen = () => {
      setConnected(true);
      console.log('WebSocket connected to live data');
    };

    ws.current.onclose = () => {
      setConnected(false);
      console.log('WebSocket disconnected, reconnecting in 3s...');
      reconnectTimeout.current = setTimeout(connect, 3000);
    };

    ws.current.onerror = () => {
      ws.current?.close();
    };

    ws.current.onmessage = (event) => {
      const msg = JSON.parse(event.data);
      setLastUpdate(Date.now());

      if (msg.type === 'snapshot') {
        // Full state on initial connect
        setLiveData(msg.data);
        return;
      }

      // Individual MQTT message: { topic, value, timestamp }
      const parts = msg.topic.split('/');
      const autoclaveId = parts[1];

      setLiveData((prev) => {
        const autoclave = prev[autoclaveId] || { tcs: {}, pressure: 0, vacuum: 0, status: 'unknown' };

        if (parts[2] === 'tc') {
          const tcNum = parts[3];
          return {
            ...prev,
            [autoclaveId]: {
              ...autoclave,
              tcs: {
                ...autoclave.tcs,
                [tcNum]: {
                  temperature: parseFloat(msg.value),
                  timestamp: msg.timestamp,
                },
              },
            },
          };
        } else {
          const key = parts[2];
          const value = key === 'status' ? msg.value : parseFloat(msg.value);
          return {
            ...prev,
            [autoclaveId]: {
              ...autoclave,
              [key]: value,
            },
          };
        }
      });
    };
  }, []);

  useEffect(() => {
    connect();
    return () => {
      clearTimeout(reconnectTimeout.current);
      ws.current?.close();
    };
  }, [connect]);

  return { liveData, connected, lastUpdate };
}
