import type { ClientMessage, JoinRoomResponse, RoomInfo, SessionInfo, ViewerSpec } from '@ww/shared';
import { create } from 'zustand';
import { api, json } from '../app/api';

export type SeatCredential = JoinRoomResponse & { name: string };
type RoomResponse = { room: RoomInfo | null };

const credentialKey = 'ww.room.seat.v1';
const nicknameKey = 'ww.room.name.v1';
const offlineSession: SessionInfo = { host: true, lan: { reachable: false, urls: [] } };

function readCredential(): SeatCredential | null {
  try {
    const value = JSON.parse(localStorage.getItem(credentialKey) ?? 'null') as Partial<SeatCredential> | null;
    if (value && typeof value.roomId === 'string' && typeof value.name === 'string' &&
      typeof value.seat === 'number' && Number.isSafeInteger(value.seat) && value.seat > 0 && typeof value.token === 'string' && value.token) {
      return { roomId: value.roomId, name: value.name, seat: value.seat, token: value.token };
    }
  } catch { /* 存储不可用时仍可在当前页面会话内入座。 */ }
  return null;
}

export const useRoom = create<{
  session: SessionInfo | null; room: RoomInfo | null; credential: SeatCredential | null;
}>(() => ({ session: null, room: null, credential: readCredential() }));

export async function loadSession(signal: AbortSignal) {
  const session = await api<SessionInfo>('/session', { signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]) })
    .catch(() => offlineSession);
  if (!signal.aborted) useRoom.setState({ session });
}

export function setHost(host: boolean) {
  useRoom.setState((state) => state.session?.host === host ? state : { session: { ...(state.session ?? offlineSession), host } });
}

export function lastNickname() {
  try { return localStorage.getItem(nicknameKey) ?? ''; }
  catch { return ''; }
}

export function validNickname(name: string) {
  const length = Array.from(name.trim()).length;
  return length >= 1 && length <= 12;
}

export function rememberNickname(name: string) {
  if (!validNickname(name)) return;
  try { localStorage.setItem(nicknameKey, name.trim()); } catch { /* 当前输入仍可用于入座。 */ }
}

function persistCredential(credential: SeatCredential | null) {
  try {
    if (credential) localStorage.setItem(credentialKey, JSON.stringify(credential));
    else localStorage.removeItem(credentialKey);
  } catch { /* 当前会话仍有内存中的座位凭证。 */ }
}

export function clearCredential(expected = useRoom.getState().credential) {
  if (useRoom.getState().credential !== expected) return;
  persistCredential(null);
  useRoom.setState({ credential: null });
}

let roomRevision = 0;

export function acceptRoom(room: RoomInfo | null) {
  roomRevision++;
  const { credential } = useRoom.getState();
  if (credential && (room?.roomId !== credential.roomId ||
    !room.seats.some((seat) => seat.seat === credential.seat && seat.claimed))) {
    persistCredential(null);
    useRoom.setState({ room, credential: null });
  } else useRoom.setState({ room });
}

export async function refreshRoom(signal?: AbortSignal) {
  const revision = roomRevision;
  const response = await api<RoomResponse>('/room', { signal });
  if (revision !== roomRevision) return useRoom.getState().room;
  if (!signal?.aborted) acceptRoom(response.room);
  return response.room;
}

export async function claimSeat(seat: number, input: string) {
  const name = input.trim();
  if (!validNickname(name)) throw new Error('昵称须为 1–12 个字。');
  const credential = { ...await api<JoinRoomResponse>('/room/join', json('POST', { seat, name })), name };
  rememberNickname(name);
  persistCredential(credential);
  useRoom.setState({ credential });
  return credential;
}

export async function leaveSeat(credential: SeatCredential) {
  await api<{ ok: boolean }>('/room/leave', json('POST', { token: credential.token }));
  clearCredential(credential);
}

export function roomView(credential: SeatCredential | null, fallback: 'god' | 'audience'): ViewerSpec {
  return credential ? { kind: 'seat', seat: credential.seat } : { kind: fallback };
}

export function helloFor(viewer: ViewerSpec, credential: SeatCredential | null): Extract<ClientMessage, { t: 'hello' }> {
  return viewer.kind === 'seat' && credential?.seat === viewer.seat
    ? { t: 'hello', viewer, token: credential.token }
    : { t: 'hello', viewer };
}

export function roomSocketUrl() {
  const scheme = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${scheme}//${window.location.host}/ws`;
}
