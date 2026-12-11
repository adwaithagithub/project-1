import { Injectable, NgZone, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Client, IMessage, StompSubscription } from '@stomp/stompjs';

export type OpType = 'DOC_INSERT'|'DOC_DELETE'|'DOC_FORMAT'|'WB_ADD'|'WB_UPDATE'|'WB_DELETE'|'CURSOR'|'SELECTION'|'LASER'|'PRESENCE_JOIN'|'PRESENCE_LEAVE'|'SNAPSHOT_REQUEST';
export type ConnectionState = 'connecting'|'connected'|'disconnected'|'demo';

export interface OpMessage {
  roomId: string;
  clientId: string;
  userName?: string;
  color?: string;
  type: OpType;
  elementId?: string;
  value?: string;
  position?: number;
  y?: number;
  width?: number;
  height?: number;
  tombstone?: boolean;
  lamport?: number;
  attrs?: Record<string, any>;
  cursorX?: number;
  cursorY?: number;
  selectionStart?: number;
  selectionEnd?: number;
  sentAt?: number;
  serverTimestamp?: number;
  serverNode?: string;
  role?: 'EDITOR'|'VIEWER';
}

export interface DocElement { id: string; value: string; position: number; tombstone: boolean; lamport: number; clientId: string; attrs?: Record<string, any>; }
export interface BoardElement { id: string; type: string; x: number; y: number; width: number; height: number; tombstone: boolean; lamport: number; clientId: string; attrs?: Record<string, any>; }
export interface Presence { clientId: string; userName: string; color: string; role: string; cursorX: number; cursorY: number; selectionStart?: number; selectionEnd?: number; typing?: boolean; lastSeen: number; }
export interface RoomSnapshot { roomId: string; name: string; document: DocElement[]; board: BoardElement[]; presence: Presence[]; lamport: number; updatedAt: number; serverNode: string; }

interface QueuedOp { op: OpMessage; ts: number; }
export interface LaserStroke { id: string; clientId: string; color: string; userName: string; points: {x:number;y:number}[]; createdAt: number; }

@Injectable({ providedIn: 'root' })
export class RoomSyncService {
  readonly connectionState = signal<ConnectionState>('disconnected');
  readonly snapshot = signal<RoomSnapshot | null>(null);
  readonly events = signal<OpMessage[]>([]);
  readonly lastEvent = signal<OpMessage | null>(null);
  readonly presence = signal<Presence[]>([]);
  readonly serverNode = signal<string>('');
  readonly lamport = signal<number>(0);

  // --- Standout features ---
  readonly chaosMode = signal<boolean>(false);          // network chaos simulator
  readonly chaosDelayMs = signal<number>(3000);
  readonly rttMs = signal<number | null>(null);         // last observed round-trip (ms)
  readonly avgRttMs = signal<number | null>(null);
  readonly serverClockSkewMs = signal<number | null>(null);
  readonly laserStrokes = signal<LaserStroke[]>([]);    // ephemeral laser overlay
  private rttSamples: number[] = [];
  private laserBuffer: {x:number;y:number}[] = [];
  private laserFlushTimer: any = null;

  private client?: Client;
  private sub?: StompSubscription;
  private roomId = 'room-1';
  private clientId = 'u-' + Math.random().toString(36).slice(2, 10);
  private userName = 'You';
  private color = '#3B6BFF';
  private role: 'EDITOR'|'VIEWER' = 'EDITOR';
  private token: string | null = null;
  private queueKey = '';

  constructor(private zone: NgZone, private http: HttpClient) {}

  get id() { return this.clientId; }
  get name() { return this.userName; }
  get userColor() { return this.color; }
  get userRole() { return this.role; }
  get room() { return this.roomId; }

  async connect(roomId: string, userName: string, color: string, role: 'EDITOR'|'VIEWER'): Promise<void> {
    this.roomId = roomId;
    this.userName = userName || 'You';
    this.color = color || '#3B6BFF';
    this.role = role;
    this.queueKey = `nexussync:queue:${roomId}:${this.clientId}`;
    this.connectionState.set('connecting');

    await this.fetchToken();
    await this.loadSnapshot();

    const wsProto = window.location.protocol === 'https:' ? 'wss' : 'ws';
    const brokerURL = `${wsProto}://${window.location.host}/ws`;

    this.client = new Client({
      brokerURL,
      reconnectDelay: 3000,
      heartbeatIncoming: 10000,
      heartbeatOutgoing: 10000,
      connectHeaders: this.token ? { Authorization: `Bearer ${this.token}`, token: this.token } : {},
      debug: () => {},
      onConnect: () => {
        this.zone.run(() => {
          this.connectionState.set('connected');
          this.subscribe();
          this.sendPresence('PRESENCE_JOIN');
          this.flushQueue();
        });
      },
      onStompError: () => this.zone.run(() => this.connectionState.set('demo')),
      onWebSocketClose: () => this.zone.run(() => { if (this.connectionState() !== 'demo') this.connectionState.set('disconnected'); }),
      onWebSocketError: () => this.zone.run(() => { if (this.connectionState() === 'connecting') this.connectionState.set('demo'); })
    });

    try { this.client.activate(); } catch { this.connectionState.set('demo'); }
  }

  disconnect(): void {
    try { this.sendPresence('PRESENCE_LEAVE'); } catch {}
    try { this.sub?.unsubscribe(); } catch {}
    try { this.client?.deactivate(); } catch {}
    this.connectionState.set('disconnected');
  }

  tick(incoming?: number): number {
    const next = Math.max(this.lamport(), incoming || 0) + 1;
    this.lamport.set(next);
    return next;
  }

  send(op: Partial<OpMessage>): OpMessage {
    const full: OpMessage = {
      roomId: this.roomId,
      clientId: this.clientId,
      userName: this.userName,
      color: this.color,
      role: this.role,
      type: op.type as OpType,
      lamport: op.lamport ?? this.tick(),
      sentAt: Date.now(),
      ...op,
    };

    const publish = () => {
      if (this.client?.connected) {
        this.client.publish({ destination: `/app/room/${this.roomId}/op`, body: JSON.stringify(full) });
      } else {
        // offline queue (and keep local apply for optimistic UI)
        this.enqueue(full);
      }
    };

    // Network-chaos simulator: delay/buffer outgoing ops (proves CRDT handles out-of-order/delayed packets).
    if (this.chaosMode() && !this.isPresence(full.type)) {
      const delay = this.chaosDelayMs();
      setTimeout(publish, delay);
      this.pushEvent({ ...full, value: `[chaos +${delay}ms] ${full.value ?? full.type}` } as OpMessage);
      return full;
    }

    publish();
    this.pushEvent(full);
    return full;
  }

  sendPresence(type: 'PRESENCE_JOIN'|'PRESENCE_LEAVE') {
    this.send({ type, value: type === 'PRESENCE_JOIN' ? 'joined' : 'left' });
  }

  sendCursor(x: number, y: number) {
    // cursor/selection are high-frequency; don't queue offline
    const msg: OpMessage = { roomId: this.roomId, clientId: this.clientId, userName: this.userName, color: this.color, role: this.role, type: 'CURSOR', cursorX: x, cursorY: y, lamport: this.tick(), sentAt: Date.now() };
    if (this.client?.connected) this.client.publish({ destination: `/app/room/${this.roomId}/op`, body: JSON.stringify(msg) });
  }

  // Ephemeral neon laser pointer (not persisted). Points are batched into a short stroke.
  sendLaserPoint(x: number, y: number) {
    this.laserBuffer.push({ x: Math.round(x), y: Math.round(y) });
    if (this.laserFlushTimer) return;
    this.laserFlushTimer = setTimeout(() => {
      this.laserFlushTimer = null;
      const pts = this.laserBuffer.splice(0, this.laserBuffer.length);
      if (!pts.length) return;
      const msg: OpMessage = {
        roomId: this.roomId, clientId: this.clientId, userName: this.userName, color: this.color, role: this.role,
        type: 'LASER', lamport: this.tick(), sentAt: Date.now(), attrs: { points: pts }
      };
      if (this.client?.connected) this.client.publish({ destination: `/app/room/${this.roomId}/op`, body: JSON.stringify(msg) });
      // render our own laser locally too
      this.pushLaserStroke(msg);
    }, 40);
  }

  sendSelection(start: number, end: number) {
    const msg: OpMessage = { roomId: this.roomId, clientId: this.clientId, userName: this.userName, color: this.color, role: this.role, type: 'SELECTION', selectionStart: start, selectionEnd: end, lamport: this.tick(), sentAt: Date.now() };
    if (this.client?.connected) this.client.publish({ destination: `/app/room/${this.roomId}/op`, body: JSON.stringify(msg) });
  }

  private subscribe() {
    if (!this.client) return;
    this.sub = this.client.subscribe(`/topic/room/${this.roomId}`, (message: IMessage) => {
      this.zone.run(() => {
        try {
          const op = JSON.parse(message.body) as OpMessage;
          if (op.lamport) this.tick(op.lamport);
          if (op.serverNode) this.serverNode.set(op.serverNode);
          this.observeTelemetry(op);

          // Laser is ephemeral: render but don't merge into CRDT doc/board.
          if (op.type === 'LASER') {
            if (op.clientId !== this.clientId) this.pushLaserStroke(op);
            this.pushEvent(op);
            return;
          }

          // dedupe own echoed ops (we already applied optimistically)
          if (op.clientId === this.clientId && !this.isPresence(op.type)) return;
          this.applyPresenceEvent(op);
          this.pushEvent(op);
          // expose remote ops for the room component to merge
          window.dispatchEvent(new CustomEvent('nexussync:op', { detail: op }));
        } catch {}
      });
    });
  }

  private isPresence(t: OpType) { return t === 'CURSOR' || t === 'SELECTION' || t === 'LASER' || t === 'PRESENCE_JOIN' || t === 'PRESENCE_LEAVE'; }

  private pushEvent(op: OpMessage) {
    this.lastEvent.set(op);
    this.events.update(list => [...list, op].slice(-60));
  }

  private observeTelemetry(op: OpMessage) {
    // RTT: measure only our own echoed ops (server stamps serverTimestamp).
    if (op.clientId === this.clientId && op.sentAt && op.serverTimestamp) {
      const rtt = Math.max(0, Date.now() - op.sentAt);
      this.rttMs.set(rtt);
      this.rttSamples.push(rtt);
      if (this.rttSamples.length > 20) this.rttSamples.shift();
      const avg = Math.round(this.rttSamples.reduce((a,b)=>a+b,0) / this.rttSamples.length);
      this.avgRttMs.set(avg);
      // rough clock skew estimate (ms)
      this.serverClockSkewMs.set(op.serverTimestamp - (op.sentAt + Math.round(rtt/2)));
    } else if (op.serverNode) {
      // still surface node for remote ops
      this.serverNode.set(op.serverNode);
    }
  }

  pushLaserStroke(op: OpMessage) {
    const pts = (op.attrs?.['points'] as {x:number;y:number}[]) || [];
    if (!pts.length) return;
    const stroke: LaserStroke = { id: (op.elementId || (op.clientId + '-' + (op.sentAt||Date.now()))), clientId: op.clientId, color: op.color || '#FF3B8D', userName: op.userName || 'Guest', points: pts, createdAt: Date.now() };
    this.laserStrokes.update(list => [...list, stroke].slice(-40));
    // auto-fade after 1.5s
    setTimeout(() => {
      this.laserStrokes.update(list => list.filter(s => s.id !== stroke.id || (Date.now() - s.createdAt) < 1400));
    }, 1600);
  }

  toggleChaos(on?: boolean) { this.chaosMode.set(on ?? !this.chaosMode()); }
  setChaosDelay(ms: number) { this.chaosDelayMs.set(ms); }

  private applyPresenceEvent(op: OpMessage) {
    if (!this.isPresence(op.type)) return;
    this.presence.update(list => {
      const map = new Map(list.map(p => [p.clientId, { ...p }]));
      if (op.type === 'PRESENCE_LEAVE') { map.delete(op.clientId); return Array.from(map.values()); }
      const existing = map.get(op.clientId) || { clientId: op.clientId, userName: op.userName || 'Guest', color: op.color || '#888', role: op.role || 'EDITOR', cursorX: 0, cursorY: 0, lastSeen: Date.now() } as Presence;
      if (op.userName) existing.userName = op.userName;
      if (op.color) existing.color = op.color;
      if (op.cursorX !== undefined) existing.cursorX = op.cursorX;
      if (op.cursorY !== undefined) existing.cursorY = op.cursorY;
      if (op.selectionStart !== undefined) existing.selectionStart = op.selectionStart;
      if (op.selectionEnd !== undefined) existing.selectionEnd = op.selectionEnd;
      existing.lastSeen = Date.now();
      existing.typing = op.type === 'PRESENCE_JOIN' ? false : existing.typing;
      map.set(op.clientId, existing);
      return Array.from(map.values());
    });
  }

  private async fetchToken() {
    try {
      const res = await fetch(`/api/rooms/${encodeURIComponent(this.roomId)}/token?name=${encodeURIComponent(this.userName)}&role=${encodeURIComponent(this.role)}`, { method: 'POST' });
      if (res.ok) { const data = await res.json(); this.token = data.token; }
    } catch { this.token = null; }
  }

  private async loadSnapshot() {
    try {
      const res = await fetch(`/api/doc/${encodeURIComponent(this.roomId)}/sync`);
      if (res.ok) {
        const snap = await res.json() as RoomSnapshot;
        this.snapshot.set(snap);
        if (snap.presence) this.presence.set(snap.presence);
        if (snap.lamport) this.lamport.set(snap.lamport);
        if (snap.serverNode) this.serverNode.set(snap.serverNode);
        return;
      }
    } catch {}
    // demo fallback
    this.snapshot.set({ roomId: this.roomId, name: 'NexusSync Room', document: [], board: [], presence: [], lamport: 0, updatedAt: Date.now(), serverNode: 'local-demo' });
  }

  private enqueue(op: OpMessage) {
    try {
      const raw = localStorage.getItem(this.queueKey);
      const q: QueuedOp[] = raw ? JSON.parse(raw) : [];
      q.push({ op, ts: Date.now() });
      localStorage.setItem(this.queueKey, JSON.stringify(q.slice(-500)));
    } catch {}
  }

  private flushQueue() {
    try {
      const raw = localStorage.getItem(this.queueKey);
      if (!raw) return;
      const q: QueuedOp[] = JSON.parse(raw);
      localStorage.removeItem(this.queueKey);
      for (const item of q) {
        if (this.client?.connected) {
          this.client.publish({ destination: `/app/room/${this.roomId}/op`, body: JSON.stringify(item.op) });
        }
      }
      if (q.length) this.pushEvent({ roomId: this.roomId, clientId: this.clientId, type: 'PRESENCE_JOIN', value: `flushed ${q.length} offline op(s)`, lamport: this.lamport(), sentAt: Date.now() } as OpMessage);
    } catch {}
  }
}
