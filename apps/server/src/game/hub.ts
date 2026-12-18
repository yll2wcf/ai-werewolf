import type { ServerMessage, ViewerSpec } from '@ww/shared';

export interface Peer {
  readonly host: boolean;
  viewer?: ViewerSpec;
  token?: string;
  send(message: ServerMessage): void;
}

export class Hub {
  private readonly peers = new Set<Peer>();

  attach(send: Peer['send'], host: boolean): Peer {
    const peer = { send, host };
    this.peers.add(peer);
    return peer;
  }

  detach(peer: Peer): void {
    this.peers.delete(peer);
  }

  each(visit: (peer: Peer, viewer: ViewerSpec) => void): void {
    for (const peer of this.peers) if (peer.viewer) visit(peer, peer.viewer);
  }

  eachPeer(visit: (peer: Peer) => void): void {
    for (const peer of this.peers) visit(peer);
  }

  seatOnline(seat: number, token?: string): boolean {
    for (const peer of this.peers) {
      if (peer.viewer?.kind === 'seat' && peer.viewer.seat === seat && (token === undefined || peer.token === token)) return true;
    }
    return false;
  }

  broadcast(message: ServerMessage, accepts?: (viewer: ViewerSpec) => boolean): void {
    this.each((peer, viewer) => {
      if (!accepts || accepts(viewer)) peer.send(message);
    });
  }
}
