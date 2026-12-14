import { getApiBaseUrl, getStoredToken, isTauriRuntime } from "./api";

export interface RealtimeEvent {
  event: string;
  payload: Record<string, unknown>;
  ts?: string;
}

type Listener = (evt: RealtimeEvent) => void;

export function connectRealtime(
  onEvent: Listener,
  onStatus?: (connected: boolean) => void
): () => void {
  let closed = false;
  let socket: WebSocket | null = null;
  let retryTimer: number | null = null;
  let retryAttempt = 0;

  const connect = () => {
    if (closed) return;
    const token = getStoredToken();
    if (!token) {
      onStatus?.(false);
      return;
    }

    const base = getApiBaseUrl();
    const clientTag = isTauriRuntime() ? "desktop" : "web";
    let wsUrl: string;
    if (base) {
      wsUrl = `${base.replace(/^http/, "ws")}/api/v1/ws?token=${encodeURIComponent(token)}&client=${clientTag}`;
    } else {
      const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
      wsUrl = `${proto}//${window.location.host}/api/v1/ws?token=${encodeURIComponent(token)}&client=${clientTag}`;
    }

    socket = new WebSocket(wsUrl);
    socket.onopen = () => {
      retryAttempt = 0;
      onStatus?.(true);
    };
    socket.onmessage = (msg) => {
      try {
        const parsed = JSON.parse(msg.data) as RealtimeEvent;
        onEvent(parsed);
      } catch {
        // ignore malformed frames
      }
    };
    socket.onclose = (ev) => {
      onStatus?.(false);
      // Do not hammer server on explicit auth rejection (4401)
      if (!closed && ev.code !== 4401) {
        const baseDelay = Math.min(30_000, 1500 * Math.pow(2, retryAttempt));
        const jitter = Math.floor(Math.random() * 500);
        retryAttempt = Math.min(retryAttempt + 1, 6);
        retryTimer = window.setTimeout(connect, baseDelay + jitter);
      }
    };
    socket.onerror = () => {
      socket?.close();
    };
  };

  connect();

  return () => {
    closed = true;
    if (retryTimer !== null) window.clearTimeout(retryTimer);
    socket?.close();
  };
}
