import { CommonModule } from '@angular/common';
import { Component, ElementRef, HostListener, OnDestroy, OnInit, ViewChild, computed, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { Subscription } from 'rxjs';
import { BoardElement, DocElement, OpMessage, Presence, RoomSyncService } from './room-sync.service';

type Tool = 'select' | 'sticky' | 'rect' | 'ellipse' | 'arrow' | 'pen';
interface Point { x: number; y: number; }
interface UndoEntry { inverse: OpMessage[]; redo: OpMessage[]; label: string; }

@Component({
  selector: 'app-room',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink],
  templateUrl: './room.component.html',
  styleUrl: './room.component.css'
})
export class RoomComponent implements OnInit, OnDestroy {
  @ViewChild('boardSurface') boardSurface?: ElementRef<HTMLDivElement>;
  @ViewChild('docEditor') docEditor?: ElementRef<HTMLDivElement>;

  roomId = 'room-1';
  role: 'EDITOR' | 'VIEWER' = 'EDITOR';
  userName = 'You';
  userColor = this.pickColor();
  copied = signal(false);
  activeTab = signal<'doc' | 'board'>('doc');
  activeTool = signal<Tool>('select');
  statusMsg = signal('Joining room...');

  // doc state
  docMap = signal<Map<string, DocElement>>(new Map());
  selectionStart = signal<number | null>(null);
  selectionEnd = signal<number | null>(null);
  boldOn = signal(false);
  italicOn = signal(false);
  headingOn = signal(false);

  // board state
  boardMap = signal<Map<string, BoardElement>>(new Map());
  zoom = signal(1);
  pan = signal<Point>({ x: 40, y: 40 });
  panning = false;
  panStart: Point | null = null;
  panOrigin: Point | null = null;
  draggingId: string | null = null;
  dragOffset: Point = { x: 0, y: 0 };
  drawingPenId: string | null = null;
  selectedBoardId = signal<string | null>(null);

  // cursors
  myCursor = signal<Point>({ x: 20, y: 20 });
  private lastCursorSend = 0;

  // undo/redo
  undoStack: UndoEntry[] = [];
  redoStack: UndoEntry[] = [];

  // inspector / simulator
  inspectorOpen = signal(true);
  botRunning = signal(false);
  private botTimer?: number;

  // standout features
  laserMode = signal(false);
  replayMode = signal(false);
  replayIndex = signal(0);
  replayMax = signal(0);
  replaying = signal(false);
  private replayTimer?: number;
  private historyCache: OpMessage[] = [];
  private liveDocSnapshot: Map<string, DocElement> | null = null;
  private liveBoardSnapshot: Map<string, BoardElement> | null = null;

  // presence
  readonly remotePresence = computed(() => this.sync.presence().filter(p => p.clientId !== this.sync.id));

  private routeSub?: Subscription;
  private opHandler = (e: Event) => this.onRemoteOp((e as CustomEvent<OpMessage>).detail);

  constructor(public sync: RoomSyncService, private route: ActivatedRoute) {}

  orderedDoc = computed(() => {
    const arr = Array.from(this.docMap().values()).filter(e => !e.tombstone);
    arr.sort((a, b) => a.position - b.position || a.lamport - b.lamport || a.clientId.localeCompare(b.clientId));
    return arr;
  });

  boardItems = computed(() => Array.from(this.boardMap().values()).filter(e => !e.tombstone));
  canEdit = computed(() => this.role === 'EDITOR');
  statusLabel = computed(() => {
    const s = this.sync.connectionState();
    if (s === 'connected') return 'Live — connected to Spring Boot';
    if (s === 'connecting') return 'Connecting...';
    if (s === 'demo') return 'Demo mode (backend offline) — local edits still work';
    return 'Disconnected';
  });

  ngOnInit(): void {
    this.routeSub = this.route.paramMap.subscribe(async params => {
      this.roomId = params.get('roomId') || 'room-1';
      await this.sync.connect(this.roomId, this.userName, this.userColor, this.role);
      this.hydrateFromSnapshot();
      this.statusMsg.set('Connected. Edits sync in real time.');
    });
    window.addEventListener('nexussync:op', this.opHandler as EventListener);
  }

  ngOnDestroy(): void {
    window.removeEventListener('nexussync:op', this.opHandler as EventListener);
    this.routeSub?.unsubscribe();
    if (this.botTimer) window.clearInterval(this.botTimer);
    this.sync.disconnect();
  }

  private hydrateFromSnapshot() {
    const snap = this.sync.snapshot();
    if (!snap) return;
    const dm = new Map<string, DocElement>();
    (snap.document || []).forEach(d => dm.set(d.id, { ...d }));
    this.docMap.set(dm);
    const bm = new Map<string, BoardElement>();
    (snap.board || []).forEach(b => bm.set(b.id, { ...b }));
    this.boardMap.set(bm);
  }

  // ---------- DOC (sequence CRDT) ----------
  onDocKeydown(ev: KeyboardEvent) {
    if (!this.canEdit()) return;
    if (ev.metaKey || ev.ctrlKey) {
      if (ev.key.toLowerCase() === 'z' && !ev.shiftKey) { ev.preventDefault(); this.undo(); return; }
      if (ev.key.toLowerCase() === 'z' && ev.shiftKey || ev.key.toLowerCase() === 'y') { ev.preventDefault(); this.redo(); return; }
      if (ev.key.toLowerCase() === 'b') { ev.preventDefault(); this.toggleFormat('bold'); return; }
      if (ev.key.toLowerCase() === 'i') { ev.preventDefault(); this.toggleFormat('italic'); return; }
      return;
    }
    if (ev.key === 'Backspace') { ev.preventDefault(); this.deleteAtCaret(); return; }
    if (ev.key === 'Enter') { ev.preventDefault(); this.insertText('\n'); return; }
    if (ev.key.length === 1) { ev.preventDefault(); this.insertText(ev.key); return; }
  }

  insertText(text: string) {
    const ordered = this.orderedDoc();
    const caret = this.caretIndex();
    const left = caret > 0 ? ordered[caret - 1] : null;
    const right = caret < ordered.length ? ordered[caret] : null;
    const ops: OpMessage[] = [];
    const inverse: OpMessage[] = [];
    let leftPos = left ? left.position : 0;
    const rightPos = right ? right.position : leftPos + 2;
    const step = (rightPos - leftPos) / (text.length + 1);
    for (let i = 0; i < text.length; i++) {
      leftPos += step;
      const id = this.makeId();
      const attrs: Record<string, any> = {};
      if (this.boldOn()) attrs['bold'] = true;
      if (this.italicOn()) attrs['italic'] = true;
      if (this.headingOn()) attrs['heading'] = true;
      const el: DocElement = { id, value: text[i], position: leftPos, tombstone: false, lamport: this.sync.tick(), clientId: this.sync.id, attrs };
      this.upsertDocLocal(el);
      const op = this.sync.send({ type: 'DOC_INSERT', elementId: id, value: text[i], position: leftPos, attrs });
      ops.push(op);
      inverse.push({ ...op, type: 'DOC_DELETE', tombstone: true });
    }
    this.pushUndo({ inverse, redo: ops, label: 'type' });
    this.setCaret(caret + text.length);
    this.sync.sendSelection(this.caretIndex(), this.caretIndex());
  }

  deleteAtCaret() {
    const ordered = this.orderedDoc();
    const caret = this.caretIndex();
    if (caret <= 0) return;
    const target = ordered[caret - 1];
    if (!target) return;
    this.tombstoneDocLocal(target.id);
    const op = this.sync.send({ type: 'DOC_DELETE', elementId: target.id, position: target.position, tombstone: true });
    this.pushUndo({ inverse: [{ ...op, type: 'DOC_INSERT', elementId: target.id, value: target.value, position: target.position, attrs: target.attrs }], redo: [op], label: 'delete' });
    this.setCaret(caret - 1);
  }

  toggleFormat(kind: 'bold'|'italic'|'heading') {
    if (kind === 'bold') this.boldOn.set(!this.boldOn());
    if (kind === 'italic') this.italicOn.set(!this.italicOn());
    if (kind === 'heading') this.headingOn.set(!this.headingOn());
    // apply to selection range
    const s = this.selectionStart(); const e = this.selectionEnd();
    if (s == null || e == null || s === e) return;
    const ordered = this.orderedDoc();
    const [from, to] = s < e ? [s, e] : [e, s];
    for (let i = from; i < to && i < ordered.length; i++) {
      const el = ordered[i];
      const attrs = { ...(el.attrs || {}), [kind]: (kind === 'bold' ? this.boldOn() : kind === 'italic' ? this.italicOn() : this.headingOn()) };
      this.upsertDocLocal({ ...el, attrs, lamport: this.sync.tick() });
      this.sync.send({ type: 'DOC_FORMAT', elementId: el.id, attrs, position: el.position });
    }
  }

  onDocMouseUp() {
    const sel = window.getSelection();
    if (!sel || !this.docEditor) return;
    // approximate selection by mapping anchor/focus offsets within editor text nodes
    const text = this.orderedDoc().map(c => c.value).join('');
    const base = this.getSelectionIndices();
    if (base) {
      this.selectionStart.set(base.start);
      this.selectionEnd.set(base.end);
      this.sync.sendSelection(base.start, base.end);
    }
  }

  private getSelectionIndices(): { start: number; end: number } | null {
    const sel = window.getSelection();
    const root = this.docEditor?.nativeElement;
    if (!sel || !root || sel.rangeCount === 0) return null;
    const range = sel.getRangeAt(0);
    if (!root.contains(range.startContainer) || !root.contains(range.endContainer)) return null;
    const preStart = range.cloneRange(); preStart.selectNodeContents(root); preStart.setEnd(range.startContainer, range.startOffset);
    const preEnd = range.cloneRange(); preEnd.selectNodeContents(root); preEnd.setEnd(range.endContainer, range.endOffset);
    return { start: preStart.toString().length, end: preEnd.toString().length };
  }

  caretIndex(): number {
    const s = this.selectionStart(); const e = this.selectionEnd();
    if (s == null && e == null) return this.orderedDoc().length;
    return Math.max(s ?? 0, e ?? 0);
  }
  setCaret(i: number) { this.selectionStart.set(i); this.selectionEnd.set(i); }

  private upsertDocLocal(el: DocElement) {
    const m = new Map(this.docMap());
    m.set(el.id, { ...el });
    this.docMap.set(m);
  }
  private tombstoneDocLocal(id: string) {
    const m = new Map(this.docMap());
    const ex = m.get(id);
    if (ex) m.set(id, { ...ex, tombstone: true });
    this.docMap.set(m);
  }

  // ---------- WHITEBOARD ----------
  onBoardPointerDown(ev: MouseEvent) {
    if (ev.button !== 0) return;
    const pt = this.boardPoint(ev);
    if (this.activeTool() === 'select') {
      // hit test
      const hit = this.hitTest(pt);
      if (hit) {
        this.selectedBoardId.set(hit.id);
        this.draggingId = hit.id;
        this.dragOffset = { x: pt.x - hit.x, y: pt.y - hit.y };
      } else {
        this.selectedBoardId.set(null);
        this.panning = true; this.panStart = { x: ev.clientX, y: ev.clientY }; this.panOrigin = { ...this.pan() };
      }
      return;
    }
    if (!this.canEdit()) return;
    const id = this.makeId();
    const base: BoardElement = { id, type: this.activeTool(), x: pt.x, y: pt.y, width: 160, height: 120, tombstone: false, lamport: this.sync.tick(), clientId: this.sync.id, attrs: {} };
    if (this.activeTool() === 'sticky') { base.width = 220; base.height = 170; base.attrs = { text: 'New note', color: '#FEF3C7' }; }
    if (this.activeTool() === 'rect') { base.attrs = { fill: '#DBEAFE', stroke: '#3B6BFF' }; }
    if (this.activeTool() === 'ellipse') { base.width = 160; base.height = 120; base.attrs = { fill: '#DCFCE7', stroke: '#10B981' }; }
    if (this.activeTool() === 'arrow') { base.width = 200; base.height = 6; base.attrs = { stroke: '#7C5CFC' }; }
    if (this.activeTool() === 'pen') { base.width = 0; base.height = 0; base.attrs = { stroke: this.userColor, points: [{ x: pt.x, y: pt.y }] }; this.drawingPenId = id; }
    this.upsertBoardLocal(base);
    this.sync.send({ type: 'WB_ADD', elementId: id, value: base.type, position: base.x, y: base.y, width: base.width, height: base.height, attrs: base.attrs });
    this.pushUndo({ label: 'add', inverse: [this.syncMsg('WB_DELETE', base)], redo: [this.syncMsg('WB_ADD', base)] });
    this.selectedBoardId.set(id);
  }

  onBoardPointerMove(ev: MouseEvent) {
    const pt = this.boardPoint(ev);
    this.myCursor.set(pt);
    const now = performance.now();
    if (now - this.lastCursorSend > 33) { this.lastCursorSend = now; this.sync.sendCursor(pt.x, pt.y); }
    if (this.laserMode() && (ev.buttons & 1) === 1) {
      this.sync.sendLaserPoint(pt.x, pt.y);
    }

    if (this.panning && this.panStart && this.panOrigin) {
      this.pan.set({ x: this.panOrigin.x + (ev.clientX - this.panStart.x), y: this.panOrigin.y + (ev.clientY - this.panStart.y) });
      return;
    }
    if (this.drawingPenId) {
      const el = this.boardMap().get(this.drawingPenId);
      if (el) {
        const points = [...((el.attrs?.['points'] as Point[]) || []), pt];
        const updated = { ...el, attrs: { ...(el.attrs || {}), points }, lamport: this.sync.tick() };
        this.upsertBoardLocal(updated);
        // throttle pen updates
        if (points.length % 3 === 0) this.sync.send({ type: 'WB_UPDATE', elementId: el.id, value: el.type, position: el.x, y: el.y, width: el.width, height: el.height, attrs: updated.attrs });
      }
      return;
    }
    if (this.draggingId) {
      const el = this.boardMap().get(this.draggingId);
      if (el && this.canEdit()) {
        const updated = { ...el, x: pt.x - this.dragOffset.x, y: pt.y - this.dragOffset.y, lamport: this.sync.tick() };
        this.upsertBoardLocal(updated);
      }
    }
  }

  onBoardPointerUp() {
    if (this.draggingId) {
      const el = this.boardMap().get(this.draggingId);
      if (el && this.canEdit()) {
        this.sync.send({ type: 'WB_UPDATE', elementId: el.id, value: el.type, position: el.x, y: el.y, width: el.width, height: el.height, attrs: el.attrs });
      }
    }
    if (this.drawingPenId) {
      const el = this.boardMap().get(this.drawingPenId);
      if (el) this.sync.send({ type: 'WB_UPDATE', elementId: el.id, value: el.type, position: el.x, y: el.y, width: el.width, height: el.height, attrs: el.attrs });
    }
    this.draggingId = null; this.panning = false; this.panStart = null; this.panOrigin = null; this.drawingPenId = null;
  }

  onWheel(ev: WheelEvent) {
    if (!ev.ctrlKey && !ev.metaKey) return; // allow normal scroll
    ev.preventDefault();
    const delta = ev.deltaY < 0 ? 0.1 : -0.1;
    const next = Math.min(4, Math.max(0.25, +(this.zoom() + delta).toFixed(2)));
    this.zoom.set(next);
  }

  zoomIn() { this.zoom.set(Math.min(4, +(this.zoom() + 0.1).toFixed(2))); }
  zoomOut() { this.zoom.set(Math.max(0.25, +(this.zoom() - 0.1).toFixed(2))); }
  resetView() { this.zoom.set(1); this.pan.set({ x: 40, y: 40 }); }

  deleteSelectedBoard() {
    const id = this.selectedBoardId();
    if (!id || !this.canEdit()) return;
    const el = this.boardMap().get(id);
    if (!el) return;
    this.upsertBoardLocal({ ...el, tombstone: true });
    this.sync.send({ type: 'WB_DELETE', elementId: id, value: el.type });
    this.pushUndo({ label: 'delete', inverse: [this.syncMsg('WB_ADD', { ...el, tombstone: false })], redo: [this.syncMsg('WB_DELETE', el)] });
    this.selectedBoardId.set(null);
  }

  updateStickyText(id: string, text: string) {
    const el = this.boardMap().get(id); if (!el) return;
    const updated = { ...el, attrs: { ...(el.attrs || {}), text } , lamport: this.sync.tick() };
    this.upsertBoardLocal(updated);
    this.sync.send({ type: 'WB_UPDATE', elementId: id, value: el.type, position: el.x, y: el.y, width: el.width, height: el.height, attrs: updated.attrs });
  }

  private boardPoint(ev: MouseEvent): Point {
    const rect = (this.boardSurface?.nativeElement.getBoundingClientRect()) || { left: 0, top: 0 } as DOMRect;
    const z = this.zoom(); const p = this.pan();
    return { x: (ev.clientX - rect.left - p.x) / z, y: (ev.clientY - rect.top - p.y) / z };
  }
  private hitTest(pt: Point): BoardElement | null {
    const items = [...this.boardItems()].reverse();
    for (const el of items) {
      if (el.type === 'pen') continue;
      const w = el.width || 160; const h = el.height || 120;
      if (pt.x >= el.x && pt.x <= el.x + w && pt.y >= el.y && pt.y <= el.y + h) return el;
    }
    return null;
  }
  private upsertBoardLocal(el: BoardElement) { const m = new Map(this.boardMap()); m.set(el.id, { ...el }); this.boardMap.set(m); }
  private syncMsg(type: any, el: BoardElement): OpMessage { return { roomId: this.roomId, clientId: this.sync.id, type, elementId: el.id, value: el.type, position: el.x, y: el.y, width: el.width, height: el.height, attrs: el.attrs } as OpMessage; }

  // ---------- REMOTE OPS ----------
  private onRemoteOp(op: OpMessage) {
    if (!op || op.clientId === this.sync.id) return;
    switch (op.type) {
      case 'DOC_INSERT': {
        if (!op.elementId) return;
        const el: DocElement = { id: op.elementId, value: op.value || '', position: op.position ?? 0, tombstone: false, lamport: op.lamport || 0, clientId: op.clientId, attrs: op.attrs || {} };
        const m = new Map(this.docMap()); const ex = m.get(el.id);
        if (!ex) m.set(el.id, el); else if (ex.tombstone) { /* keep tombstone */ }
        this.docMap.set(m); break;
      }
      case 'DOC_DELETE': {
        if (!op.elementId) return; const m = new Map(this.docMap()); const ex = m.get(op.elementId);
        if (ex) { m.set(op.elementId, { ...ex, tombstone: true, lamport: op.lamport || ex.lamport }); this.docMap.set(m); }
        else { m.set(op.elementId, { id: op.elementId, value: '', position: op.position ?? 0, tombstone: true, lamport: op.lamport || 0, clientId: op.clientId }); this.docMap.set(m); }
        break;
      }
      case 'DOC_FORMAT': {
        if (!op.elementId) return; const m = new Map(this.docMap()); const ex = m.get(op.elementId);
        if (ex) { m.set(op.elementId, { ...ex, attrs: { ...(ex.attrs||{}), ...(op.attrs||{}) }, lamport: op.lamport || ex.lamport }); this.docMap.set(m); }
        break;
      }
      case 'WB_ADD':
      case 'WB_UPDATE': {
        if (!op.elementId) return; const m = new Map(this.boardMap()); const ex = m.get(op.elementId);
        const next: BoardElement = { id: op.elementId, type: op.value || ex?.type || 'rect', x: op.position ?? ex?.x ?? 0, y: op.y ?? ex?.y ?? 0, width: op.width ?? ex?.width ?? 160, height: op.height ?? ex?.height ?? 120, tombstone: !!op.tombstone, lamport: op.lamport || 0, clientId: op.clientId, attrs: { ...(ex?.attrs||{}), ...(op.attrs||{}) } };
        if (!ex || next.lamport >= ex.lamport) { m.set(next.id, next); this.boardMap.set(m); }
        break;
      }
      case 'WB_DELETE': {
        if (!op.elementId) return; const m = new Map(this.boardMap()); const ex = m.get(op.elementId);
        if (ex) { m.set(ex.id, { ...ex, tombstone: true, lamport: op.lamport || ex.lamport }); this.boardMap.set(m); }
        else { m.set(op.elementId, { id: op.elementId, type: op.value || 'rect', x: op.position ?? 0, y: op.y ?? 0, width: op.width ?? 0, height: op.height ?? 0, tombstone: true, lamport: op.lamport || 0, clientId: op.clientId, attrs: {} }); this.boardMap.set(m); }
        break;
      }
      default: break;
    }
  }

  // ---------- UNDO / REDO (per-user) ----------
  private pushUndo(entry: UndoEntry) { this.undoStack.push(entry); if (this.undoStack.length > 100) this.undoStack.shift(); this.redoStack = []; }
  undo() { const e = this.undoStack.pop(); if (!e) return; for (const op of e.inverse) this.applyLocalInverse(op); this.redoStack.push(e); this.statusMsg.set('Undid: ' + e.label); }
  redo() { const e = this.redoStack.pop(); if (!e) return; for (const op of e.redo) this.applyLocalInverse(op); this.undoStack.push(e); this.statusMsg.set('Redid: ' + e.label); }
  private applyLocalInverse(op: OpMessage) {
    // apply locally and send
    if (op.type === 'DOC_INSERT' && op.elementId) { const el: DocElement = { id: op.elementId, value: op.value || '', position: op.position ?? 0, tombstone: false, lamport: this.sync.tick(), clientId: this.sync.id, attrs: op.attrs || {} }; this.upsertDocLocal(el); this.sync.send({ ...op, lamport: el.lamport }); }
    else if (op.type === 'DOC_DELETE' && op.elementId) { this.tombstoneDocLocal(op.elementId); this.sync.send({ ...op, lamport: this.sync.tick(), tombstone: true }); }
    else if (op.type === 'WB_ADD' && op.elementId) { const el: BoardElement = { id: op.elementId, type: op.value || 'rect', x: op.position ?? 0, y: op.y ?? 0, width: op.width ?? 160, height: op.height ?? 120, tombstone: false, lamport: this.sync.tick(), clientId: this.sync.id, attrs: op.attrs || {} }; this.upsertBoardLocal(el); this.sync.send({ ...op, lamport: el.lamport }); }
    else if (op.type === 'WB_DELETE' && op.elementId) { const ex = this.boardMap().get(op.elementId); if (ex) { this.upsertBoardLocal({ ...ex, tombstone: true }); this.sync.send({ ...op, lamport: this.sync.tick() }); } }
  }

  // ---------- EXPORT ----------
  exportMarkdown() {
    const text = this.orderedDoc().map(c => c.value).join('');
    this.download('nexussync-' + this.roomId + '.md', text, 'text/markdown');
  }
  exportPDF() {
    const text = this.orderedDoc().map(c => c.value).join('');
    const esc = (s:string)=>s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
    const html = `<!doctype html><html><head><meta charset="utf-8"><title>${esc(this.roomId)}</title>
      <style>body{font-family:Georgia,serif;max-width:800px;margin:40px auto;padding:0 24px;line-height:1.8;color:#1a1c1e;}
      h1{font-family:system-ui,sans-serif;font-size:28px;margin-bottom:8px;} .meta{color:#666;font-size:13px;margin-bottom:24px;}
      pre{white-space:pre-wrap;font:inherit;}</style></head>
      <body><h1>NexusSync — ${esc(this.roomId)}</h1><div class="meta">Exported ${new Date().toLocaleString()}</div><pre>${esc(text) || '(empty document)'}</pre>
      <script>window.onload=()=>{window.print();}</script></body></html>`;
    const w = window.open('', '_blank'); if (w) { w.document.write(html); w.document.close(); }
  }
  exportJSON() {
    const payload = { roomId: this.roomId, document: this.orderedDoc(), board: this.boardItems(), exportedAt: new Date().toISOString() };
    this.download('nexussync-' + this.roomId + '.json', JSON.stringify(payload, null, 2), 'application/json');
  }
  exportBoardSVG() {
    const items = this.boardItems();
    const esc = (s: string) => (s||'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
    let body = '';
    for (const el of items) {
      if (el.type === 'rect') body += `<rect x="${el.x}" y="${el.y}" width="${el.width}" height="${el.height}" rx="10" fill="${el.attrs?.['fill']||'#DBEAFE'}" stroke="${el.attrs?.['stroke']||'#3B6BFF'}"/>`;
      else if (el.type === 'ellipse') body += `<ellipse cx="${el.x + el.width/2}" cy="${el.y + el.height/2}" rx="${el.width/2}" ry="${el.height/2}" fill="${el.attrs?.['fill']||'#DCFCE7'}" stroke="${el.attrs?.['stroke']||'#10B981'}"/>`;
      else if (el.type === 'sticky') body += `<g><rect x="${el.x}" y="${el.y}" width="${el.width}" height="${el.height}" rx="8" fill="${el.attrs?.['color']||'#FEF3C7'}" stroke="#E5D48A"/><text x="${el.x+14}" y="${el.y+30}" font-family="Plus Jakarta Sans,Arial" font-size="14" fill="#5C4A1A">${esc(String(el.attrs?.['text']||'Note'))}</text></g>`;
      else if (el.type === 'arrow') body += `<line x1="${el.x}" y1="${el.y}" x2="${el.x+el.width}" y2="${el.y+(el.height||0)}" stroke="${el.attrs?.['stroke']||'#7C5CFC'}" stroke-width="3" marker-end="url(#arrow)"/>`;
      else if (el.type === 'pen') { const pts = (el.attrs?.['points'] as Point[]||[]).map(p=>`${p.x},${p.y}`).join(' '); body += `<polyline points="${pts}" fill="none" stroke="${el.attrs?.['stroke']||'#333'}" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>`; }
    }
    const svg = `<?xml version="1.0" encoding="UTF-8"?><svg xmlns="http://www.w3.org/2000/svg" width="1600" height="1000"><defs><marker id="arrow" markerWidth="10" markerHeight="10" refX="8" refY="3" orient="auto"><path d="M0,0 L0,6 L9,3 z" fill="#7C5CFC"/></marker></defs><rect width="100%" height="100%" fill="#F8FAFC"/>${body}</svg>`;
    this.download('nexussync-' + this.roomId + '.svg', svg, 'image/svg+xml');
  }
  exportBoardPNG() {
    const svg = this.buildSVGString();
    const img = new Image();
    img.onload = () => { const c = document.createElement('canvas'); c.width = 1600; c.height = 1000; const ctx = c.getContext('2d')!; ctx.fillStyle = '#F8FAFC'; ctx.fillRect(0,0,c.width,c.height); ctx.drawImage(img,0,0); const a = document.createElement('a'); a.download = `nexussync-${this.roomId}.png`; a.href = c.toDataURL('image/png'); a.click(); };
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  }
  private buildSVGString(): string {
    const items = this.boardItems();
    const esc = (s: string) => (s||'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
    let body = '';
    for (const el of items) {
      if (el.type === 'rect') body += `<rect x="${el.x}" y="${el.y}" width="${el.width}" height="${el.height}" rx="10" fill="${el.attrs?.['fill']||'#DBEAFE'}" stroke="${el.attrs?.['stroke']||'#3B6BFF'}"/>`;
      else if (el.type === 'ellipse') body += `<ellipse cx="${el.x + el.width/2}" cy="${el.y + el.height/2}" rx="${el.width/2}" ry="${el.height/2}" fill="${el.attrs?.['fill']||'#DCFCE7'}" stroke="${el.attrs?.['stroke']||'#10B981'}"/>`;
      else if (el.type === 'sticky') body += `<g><rect x="${el.x}" y="${el.y}" width="${el.width}" height="${el.height}" rx="8" fill="${el.attrs?.['color']||'#FEF3C7'}" stroke="#E5D48A"/><text x="${el.x+14}" y="${el.y+30}" font-family="Arial" font-size="14" fill="#5C4A1A">${esc(String(el.attrs?.['text']||'Note'))}</text></g>`;
      else if (el.type === 'arrow') body += `<line x1="${el.x}" y1="${el.y}" x2="${el.x+el.width}" y2="${el.y+(el.height||0)}" stroke="${el.attrs?.['stroke']||'#7C5CFC'}" stroke-width="3"/>`;
      else if (el.type === 'pen') { const pts = (el.attrs?.['points'] as Point[]||[]).map(p=>`${p.x},${p.y}`).join(' '); body += `<polyline points="${pts}" fill="none" stroke="${el.attrs?.['stroke']||'#333'}" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>`; }
    }
    return `<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="1000"><rect width="100%" height="100%" fill="#F8FAFC"/>${body}</svg>`;
  }
  private download(name: string, content: string, type: string) { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([content], {type})); a.download = name; a.click(); URL.revokeObjectURL(a.href); }

  // ---------- SIMULATOR / UTILS ----------
  toggleBot() {
    if (this.botRunning()) { if (this.botTimer) window.clearInterval(this.botTimer); this.botTimer = undefined; this.botRunning.set(false); this.statusMsg.set('Bot simulator stopped.'); return; }
    this.botRunning.set(true); this.statusMsg.set('Bot simulator running — local CRDT merge demo (watch inspector/log).');
    const words = [' Hello',' from',' bot!',' ✨',' Sync',' works.'];
    let i = 0;
    this.botTimer = window.setInterval(() => {
      if (!this.botRunning()) return;
      if (this.activeTab() === 'doc') {
        const text = words[i++ % words.length];
        let leftPos = this.nextEndPos() - 1;
        const rightPos = leftPos + 2;
        const step = (rightPos - leftPos) / (text.length + 1);
        for (const ch of text) {
          leftPos += step;
          const fake: OpMessage = { roomId: this.roomId, clientId: 'bot-sim', userName: 'Bot', color: '#F43F6C', type: 'DOC_INSERT', elementId: 'bot-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2,7), value: ch, position: leftPos, lamport: this.sync.tick(), sentAt: Date.now(), role: 'EDITOR' };
          this.onRemoteOp(fake); // apply as remote op (local merge demo)
          this.sync.events.update(list => [...list, fake].slice(-60));
        }
      } else {
        const fake: OpMessage = { roomId: this.roomId, clientId: 'bot-sim', userName: 'Bot', color: '#F43F6C', type: 'CURSOR', cursorX: 100 + Math.random()*600, cursorY: 80 + Math.random()*380, lamport: this.sync.tick(), sentAt: Date.now(), role: 'EDITOR' };
        this.sync.presence.update(list => { const map = new Map(list.map(p=>[p.clientId,{...p}])); map.set('bot-sim',{clientId:'bot-sim',userName:'Bot',color:'#F43F6C',role:'EDITOR',cursorX:fake.cursorX||0,cursorY:fake.cursorY||0,lastSeen:Date.now(), typing:true}); return Array.from(map.values()); });
        this.sync.events.update(list => [...list, fake].slice(-60));
      }
    }, 900);
  }

  // ---------- STANDOUT FEATURES ----------
  toggleChaos() { this.sync.toggleChaos(); this.statusMsg.set(this.sync.chaosMode() ? `Network chaos ON — outgoing ops delayed ${this.sync.chaosDelayMs()}ms` : 'Network chaos OFF'); }
  setChaosDelay(v: string) { const n = Number(v); if (!Number.isNaN(n)) { this.sync.setChaosDelay(n); if (this.sync.chaosMode()) this.statusMsg.set(`Chaos delay set to ${n}ms`); } }
  toggleLaser() { this.laserMode.set(!this.laserMode()); this.statusMsg.set(this.laserMode() ? 'Laser pointer ON — drag on board to draw a fading neon trail' : 'Laser pointer OFF'); }

  async loadHistory() {
    try {
      const res = await fetch(`/api/doc/${encodeURIComponent(this.roomId)}/history`);
      if (!res.ok) { this.statusMsg.set('History unavailable (backend offline?)'); return; }
      const ops = await res.json() as OpMessage[];
      this.historyCache = ops || [];
      this.replayMax.set(this.historyCache.length);
      this.replayIndex.set(this.historyCache.length);
      this.statusMsg.set(`Loaded ${this.historyCache.length} history op(s). Drag the scrubber to time-travel.`);
    } catch { this.statusMsg.set('Failed to load history.'); }
  }

  enterReplay() {
    if (!this.historyCache.length) { this.loadHistory().then(()=>{ if(this.historyCache.length) this.enterReplay(); }); return; }
    if (!this.replayMode()) {
      this.liveDocSnapshot = new Map(this.docMap());
      this.liveBoardSnapshot = new Map(this.boardMap());
    }
    this.replayMode.set(true);
    this.applyReplay(this.replayIndex());
  }
  exitReplay() {
    this.replayMode.set(false);
    this.stopReplayPlay();
    if (this.liveDocSnapshot) this.docMap.set(new Map(this.liveDocSnapshot));
    if (this.liveBoardSnapshot) this.boardMap.set(new Map(this.liveBoardSnapshot));
    this.statusMsg.set('Exited time-travel. Live state restored.');
  }
  onReplayInput(v: string) {
    const n = Number(v); if (Number.isNaN(n)) return;
    this.replayIndex.set(n);
    if (!this.replayMode()) this.enterReplay(); else this.applyReplay(n);
  }
  applyReplay(n: number) {
    const doc = new Map<string, DocElement>();
    const board = new Map<string, BoardElement>();
    const limit = Math.max(0, Math.min(n, this.historyCache.length));
    for (let i = 0; i < limit; i++) this.applyOpToMaps(this.historyCache[i], doc, board);
    this.docMap.set(doc);
    this.boardMap.set(board);
    this.statusMsg.set(`Time-travel: replaying ${limit}/${this.historyCache.length} op(s).`);
  }
  toggleReplayPlay() {
    if (this.replaying()) { this.stopReplayPlay(); return; }
    if (!this.replayMode()) this.enterReplay();
    this.replaying.set(true);
    this.replayTimer = window.setInterval(() => {
      const next = this.replayIndex() + 1;
      if (next > this.replayMax()) { this.stopReplayPlay(); return; }
      this.replayIndex.set(next);
      this.applyReplay(next);
    }, 250);
  }
  stopReplayPlay() { if (this.replayTimer) { window.clearInterval(this.replayTimer); this.replayTimer = undefined; } this.replaying.set(false); }

  private applyOpToMaps(op: OpMessage, doc: Map<string, DocElement>, board: Map<string, BoardElement>) {
    switch (op.type) {
      case 'DOC_INSERT': {
        if (!op.elementId) return;
        const ex = doc.get(op.elementId);
        if (!ex) doc.set(op.elementId, { id: op.elementId, value: op.value || '', position: op.position ?? 0, tombstone: false, lamport: op.lamport || 0, clientId: op.clientId, attrs: op.attrs || {} });
        break;
      }
      case 'DOC_DELETE': {
        if (!op.elementId) return;
        const ex = doc.get(op.elementId);
        if (ex) doc.set(op.elementId, { ...ex, tombstone: true, lamport: op.lamport || ex.lamport });
        else doc.set(op.elementId, { id: op.elementId, value: '', position: op.position ?? 0, tombstone: true, lamport: op.lamport || 0, clientId: op.clientId });
        break;
      }
      case 'DOC_FORMAT': {
        if (!op.elementId) return; const ex = doc.get(op.elementId);
        if (ex) doc.set(op.elementId, { ...ex, attrs: { ...(ex.attrs||{}), ...(op.attrs||{}) }, lamport: op.lamport || ex.lamport });
        break;
      }
      case 'WB_ADD':
      case 'WB_UPDATE': {
        if (!op.elementId) return; const ex = board.get(op.elementId);
        const next: BoardElement = { id: op.elementId, type: op.value || ex?.type || 'rect', x: op.position ?? ex?.x ?? 0, y: op.y ?? ex?.y ?? 0, width: op.width ?? ex?.width ?? 160, height: op.height ?? ex?.height ?? 120, tombstone: !!op.tombstone, lamport: op.lamport || 0, clientId: op.clientId, attrs: { ...(ex?.attrs||{}), ...(op.attrs||{}) } };
        if (!ex || next.lamport >= ex.lamport) board.set(next.id, next);
        break;
      }
      case 'WB_DELETE': {
        if (!op.elementId) return; const ex = board.get(op.elementId);
        if (ex) board.set(ex.id, { ...ex, tombstone: true, lamport: op.lamport || ex.lamport });
        else board.set(op.elementId, { id: op.elementId, type: op.value || 'rect', x: op.position ?? 0, y: op.y ?? 0, width: op.width ?? 0, height: op.height ?? 0, tombstone: true, lamport: op.lamport || 0, clientId: op.clientId, attrs: {} });
        break;
      }
      default: break;
    }
  }

  laserStrokePoints(stroke: { points: {x:number;y:number}[] }): string { return (stroke.points||[]).map(p=>`${p.x},${p.y}`).join(' '); }

  private nextEndPos(): number { const o = this.orderedDoc(); return (o.length ? o[o.length-1].position : 0) + 1; }

  followUser(p: Presence) { if (p.cursorX == null) return; this.pan.set({ x: 200 - p.cursorX * this.zoom(), y: 200 - p.cursorY * this.zoom() }); this.statusMsg.set(`Following ${p.userName}`); }

  copyLink() { navigator.clipboard?.writeText(window.location.href).then(()=>{ this.copied.set(true); setTimeout(()=>this.copied.set(false),1500); }); }
  makeId() { return this.sync.id + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2,8); }
  pickColor() { const c = ['#3B6BFF','#00BFA5','#F59E0B','#F43F6C','#7C5CFC','#0EA5E9']; return c[Math.floor(Math.random()*c.length)]; }
  trackByIndex(i:number){return i;} trackById(_:number, it:any){return it.id||it.clientId;}
  displayName(p: Presence) { return p.clientId === this.sync.id ? 'You' : p.userName; }
  penPoints(el: BoardElement): string { return ((el.attrs?.['points'] as Point[])||[]).map(p=>`${p.x},${p.y}`).join(' '); }

  isRemoteSelected(index: number): boolean {
    return this.remotePresence().some(p => {
      if (p.selectionStart == null || p.selectionEnd == null || p.selectionStart === p.selectionEnd) return false;
      const a = Math.min(p.selectionStart, p.selectionEnd);
      const b = Math.max(p.selectionStart, p.selectionEnd);
      return index >= a && index < b;
    });
  }
  remoteSelectionColor(index: number): string | null {
    const p = this.remotePresence().find(p => {
      if (p.selectionStart == null || p.selectionEnd == null || p.selectionStart === p.selectionEnd) return false;
      const a = Math.min(p.selectionStart, p.selectionEnd);
      const b = Math.max(p.selectionStart, p.selectionEnd);
      return index >= a && index < b;
    });
    if (!p) return null;
    // soft tint from user color
    return p.color + '33';
  }

  @HostListener('window:beforeunload') beforeUnload() { this.sync.disconnect(); }
}
