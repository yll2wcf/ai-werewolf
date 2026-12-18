import type { ClientMessage, ServerMessage } from '@ww/shared';
import { useEffect, useState } from 'react';
import { toast } from '../ui/toast';
import { acceptRoom, clearCredential, helloFor, roomSocketUrl, setHost, useRoom } from './store';

type Connection = 'connecting' | 'ready' | 'reconnecting';

export function useRoomChannel() {
  const credential = useRoom((state) => state.credential);
  const [connection, setConnection] = useState<Connection>('connecting');
  useEffect(() => {
    let disposed = false;
    let socket: WebSocket | undefined;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let heartbeat: ReturnType<typeof setInterval> | undefined;
    let attempts = 0;
    let lastMessage = 0;
    let welcomed = false;
    let hasSnapshot = false;

    function reconnect() {
      clearInterval(heartbeat);
      if (disposed) return;
      setConnection('reconnecting');
      retry = setTimeout(open, Math.min(8000, 750 * 2 ** attempts++));
    }

    function send(message: ClientMessage) {
      if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
    }

    function open() {
      try { socket = new WebSocket(roomSocketUrl()); }
      catch { reconnect(); return; }
      const current = socket;
      welcomed = false;
      hasSnapshot = false;
      lastMessage = performance.now();
      current.onopen = () => {
        if (credential) send(helloFor({ kind: 'seat', seat: credential.seat }, credential));
      };
      current.onmessage = ({ data }) => {
        if (disposed || useRoom.getState().credential !== credential) return;
        lastMessage = performance.now();
        try {
          const message = JSON.parse(data as string) as ServerMessage;
          switch (message.t) {
            case 'room':
              attempts = 0;
              hasSnapshot = true;
              acceptRoom(message.room);
              setConnection('ready');
              break;
            case 'welcome':
              welcomed = true;
              if (message.host !== undefined) setHost(message.host);
              if (credential && (message.viewer.kind !== 'seat' || message.viewer.seat !== credential.seat)) {
                clearCredential(credential);
                toast('座位凭证已失效，请重新入座。');
              }
              break;
            case 'error':
              if (credential && !welcomed) clearCredential(credential);
              toast(message.message);
              break;
          }
        } catch { toast('收到无法读取的房间消息。'); }
      };
      current.onclose = reconnect;
      current.onerror = () => current.close();
      heartbeat = setInterval(() => {
        if (hasSnapshot && !credential) return;
        if (performance.now() - lastMessage > 27000) current.close();
        else if (welcomed) send({ t: 'ping' });
      }, 10000);
    }

    open();
    return () => {
      disposed = true;
      clearTimeout(retry);
      clearInterval(heartbeat);
      socket?.close();
    };
  }, [credential]);
  return connection;
}
