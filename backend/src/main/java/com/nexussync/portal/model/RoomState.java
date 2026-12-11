package com.nexussync.portal.model;

import java.util.*;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicLong;

/**
 * In-memory CRDT state for a room. Thread-safe enough for demo/single-node; 
 * operations are applied via RoomService synchronization.
 */
public class RoomState {
    private final String roomId;
    private final Map<String, DocElement> doc = new ConcurrentHashMap<>();
    private final Map<String, BoardElement> board = new ConcurrentHashMap<>();
    private final Map<String, Presence> presence = new ConcurrentHashMap<>();
    private final AtomicLong lamport = new AtomicLong(0);
    private volatile long updatedAt = System.currentTimeMillis();
    // Append-only op history for time-travel scrubber (capped).
    private final java.util.Deque<OpMessage> history = new java.util.ArrayDeque<>();
    private static final int MAX_HISTORY = 2000;

    public RoomState(String roomId) { this.roomId = roomId; }

    public String getRoomId() { return roomId; }
    public Map<String, DocElement> getDoc() { return doc; }
    public Map<String, BoardElement> getBoard() { return board; }
    public Map<String, Presence> getPresence() { return presence; }
    public AtomicLong getLamportClock() { return lamport; }
    public long getUpdatedAt() { return updatedAt; }
    public void touch() { this.updatedAt = System.currentTimeMillis(); }

    public synchronized void appendHistory(OpMessage op) {
        // store a shallow copy to avoid later mutation surprises
        OpMessage copy = copyOp(op);
        history.addLast(copy);
        while (history.size() > MAX_HISTORY) history.removeFirst();
    }
    public synchronized List<OpMessage> historySnapshot() { return new ArrayList<>(history); }

    private static OpMessage copyOp(OpMessage op) {
        OpMessage c = new OpMessage();
        c.setRoomId(op.getRoomId()); c.setClientId(op.getClientId()); c.setUserName(op.getUserName()); c.setColor(op.getColor());
        c.setType(op.getType()); c.setElementId(op.getElementId()); c.setValue(op.getValue()); c.setPosition(op.getPosition());
        c.setY(op.getY()); c.setWidth(op.getWidth()); c.setHeight(op.getHeight()); c.setTombstone(op.getTombstone());
        c.setLamport(op.getLamport()); c.setAttrs(op.getAttrs() == null ? null : new java.util.HashMap<>(op.getAttrs()));
        c.setCursorX(op.getCursorX()); c.setCursorY(op.getCursorY()); c.setSelectionStart(op.getSelectionStart()); c.setSelectionEnd(op.getSelectionEnd());
        c.setSentAt(op.getSentAt()); c.setServerTimestamp(op.getServerTimestamp()); c.setServerNode(op.getServerNode()); c.setRole(op.getRole());
        return c;
    }

    public long tick(long incoming) {
        long next;
        do {
            long cur = lamport.get();
            next = Math.max(cur, incoming) + 1;
        } while (!lamport.compareAndSet(lamport.get(), next));
        return next;
    }

    public List<DocElement> orderedDoc() {
        List<DocElement> list = new ArrayList<>();
        for (DocElement e : doc.values()) if (!e.isTombstone()) list.add(e);
        list.sort((a, b) -> {
            int c = Double.compare(a.getPosition(), b.getPosition());
            if (c != 0) return c;
            c = Long.compare(a.getLamport(), b.getLamport());
            if (c != 0) return c;
            return String.valueOf(a.getClientId()).compareTo(String.valueOf(b.getClientId()));
        });
        return list;
    }

    public Collection<BoardElement> activeBoard() {
        List<BoardElement> list = new ArrayList<>();
        for (BoardElement e : board.values()) if (!e.isTombstone()) list.add(e);
        return list;
    }

    public static class Presence {
        public String clientId;
        public String userName;
        public String color;
        public String role;
        public double cursorX;
        public double cursorY;
        public Integer selectionStart;
        public Integer selectionEnd;
        public boolean typing;
        public long lastSeen;
        public Presence() {}
        public Presence(String clientId, String userName, String color, String role) {
            this.clientId = clientId; this.userName = userName; this.color = color; this.role = role; this.lastSeen = System.currentTimeMillis();
        }
    }
}
