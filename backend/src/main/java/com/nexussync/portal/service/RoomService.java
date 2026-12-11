package com.nexussync.portal.service;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.nexussync.portal.model.*;
import com.nexussync.portal.store.RoomSnapshotEntity;
import com.nexussync.portal.store.RoomSnapshotRepository;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.messaging.simp.SimpMessagingTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;

import jakarta.annotation.PostConstruct;
import java.net.InetAddress;
import java.time.Instant;
import java.util.*;
import java.util.concurrent.ConcurrentHashMap;

@Service
public class RoomService {
    private static final Logger log = LoggerFactory.getLogger(RoomService.class);

    private final Map<String, RoomState> rooms = new ConcurrentHashMap<>();
    private final SimpMessagingTemplate messaging;
    private final RoomSnapshotRepository snapshots;
    private final ObjectMapper mapper;
    private final RedisPubSubService redis;
    private final String nodeId;

    @Value("${app.rate-limit.ops-per-second:60}")
    private int rateLimitPerSecond;

    private final Map<String, RateWindow> rate = new ConcurrentHashMap<>();

    public RoomService(SimpMessagingTemplate messaging,
                       RoomSnapshotRepository snapshots,
                       ObjectMapper mapper,
                       RedisPubSubService redis) {
        this.messaging = messaging;
        this.snapshots = snapshots;
        this.mapper = mapper;
        this.redis = redis;
        this.nodeId = resolveNodeId();
    }

    @PostConstruct
    public void init() {
        redis.setListener(this::applyRemote);
        for (RoomSnapshotEntity e : snapshots.findAll()) {
            try {
                RoomState state = fromSnapshotJson(e.getRoomId(), e.getPayload());
                if (state != null) rooms.put(e.getRoomId(), state);
            } catch (Exception ex) {
                log.warn("Failed to load snapshot for {}", e.getRoomId(), ex);
            }
        }
        log.info("RoomService ready on node {}", nodeId);
    }

    public String getNodeId() { return nodeId; }

    public RoomState getOrCreate(String roomId) {
        return rooms.computeIfAbsent(roomId, id -> {
            RoomState s = new RoomState(id);
            seedIfEmpty(s);
            return s;
        });
    }

    public RoomSnapshot snapshot(String roomId) {
        RoomState s = getOrCreate(roomId);
        cleanupPresence(s);
        return new RoomSnapshot(roomId, "NexusSync Room " + roomId, s.orderedDoc(), s.activeBoard(),
                new ArrayList<>(s.getPresence().values()), s.getLamportClock().get(), s.getUpdatedAt(), nodeId);
    }

    /** Append-only history for the time-travel scrubber (mutating ops only). */
    public List<OpMessage> history(String roomId) {
        return getOrCreate(roomId).historySnapshot();
    }

    private void recordHistory(RoomState state, OpMessage op) {
        if (op.getType() == null) return;
        if (op.getType() == OpType.CURSOR || op.getType() == OpType.SELECTION || op.getType() == OpType.LASER
                || op.getType() == OpType.PRESENCE_JOIN || op.getType() == OpType.PRESENCE_LEAVE || op.getType() == OpType.SNAPSHOT_REQUEST) {
            return;
        }
        state.appendHistory(op);
    }

    private boolean isEphemeral(OpType t) {
        return t == OpType.CURSOR || t == OpType.SELECTION || t == OpType.LASER;
    }

    public synchronized OpMessage handleIncoming(OpMessage op) {
        if (op.getRoomId() == null || op.getClientId() == null || op.getType() == null) {
            throw new IllegalArgumentException("Invalid operation");
        }
        enforceRateLimit(op.getClientId());
        sanitize(op);
        RoomState state = getOrCreate(op.getRoomId());
        long lamport = state.tick(op.getLamport() == null ? 0 : op.getLamport());
        op.setLamport(lamport);
        op.setSentAt(op.getSentAt() == null ? Instant.now().toEpochMilli() : op.getSentAt());
        op.setServerTimestamp(Instant.now().toEpochMilli());
        op.setServerNode(nodeId);

        // Ephemeral messages (laser/cursor/selection): broadcast only, no CRDT state, no history.
        if (isEphemeral(op.getType())) {
            messaging.convertAndSend("/topic/room/" + op.getRoomId(), op);
            redis.publish(op);
            return op;
        }

        applyOp(state, op);
        recordHistory(state, op);
        state.touch();

        messaging.convertAndSend("/topic/room/" + op.getRoomId(), op);
        redis.publish(op);
        return op;
    }

    public synchronized void applyRemote(OpMessage op) {
        if (op == null || op.getRoomId() == null) return;
        if (nodeId.equals(op.getServerNode())) return;
        RoomState state = getOrCreate(op.getRoomId());
        state.tick(op.getLamport() == null ? 0 : op.getLamport());
        if (isEphemeral(op.getType())) {
            messaging.convertAndSend("/topic/room/" + op.getRoomId(), op);
            return;
        }
        applyOp(state, op);
        recordHistory(state, op);
        state.touch();
        messaging.convertAndSend("/topic/room/" + op.getRoomId(), op);
    }

    private void applyOp(RoomState state, OpMessage op) {
        switch (op.getType()) {
            case DOC_INSERT -> applyDocInsert(state, op);
            case DOC_DELETE -> applyDocDelete(state, op);
            case DOC_FORMAT -> applyDocFormat(state, op);
            case WB_ADD, WB_UPDATE -> applyBoardUpsert(state, op);
            case WB_DELETE -> applyBoardDelete(state, op);
            case CURSOR, SELECTION, LASER, PRESENCE_JOIN -> applyPresence(state, op);
            case PRESENCE_LEAVE -> state.getPresence().remove(op.getClientId());
            case SNAPSHOT_REQUEST -> { }
        }
    }

    private void applyDocInsert(RoomState state, OpMessage op) {
        String id = op.getElementId() != null ? op.getElementId() : UUID.randomUUID().toString();
        DocElement existing = state.getDoc().get(id);
        if (existing != null) return; // idempotent
        double pos = op.getPosition() != null ? op.getPosition() : nextDocPosition(state);
        DocElement el = new DocElement(id, op.getValue() == null ? "" : op.getValue(), pos,
                op.getLamport() == null ? 0 : op.getLamport(), op.getClientId());
        if (op.getAttrs() != null) el.getAttrs().putAll(op.getAttrs());
        state.getDoc().put(id, el);
        op.setElementId(id);
    }

    private void applyDocDelete(RoomState state, OpMessage op) {
        if (op.getElementId() == null) return;
        DocElement el = state.getDoc().get(op.getElementId());
        if (el == null) {
            el = new DocElement(op.getElementId(), "", op.getPosition() != null ? op.getPosition() : 0,
                    op.getLamport() == null ? 0 : op.getLamport(), op.getClientId());
            el.setTombstone(true);
            state.getDoc().put(el.getId(), el);
            return;
        }
        if (op.getLamport() == null || op.getLamport() >= el.getLamport()) {
            el.setTombstone(true);
            if (op.getLamport() != null) el.setLamport(op.getLamport());
        }
    }

    private void applyDocFormat(RoomState state, OpMessage op) {
        if (op.getElementId() == null || op.getAttrs() == null) return;
        DocElement el = state.getDoc().get(op.getElementId());
        if (el == null) return;
        if (op.getLamport() == null || op.getLamport() >= el.getLamport()) {
            el.getAttrs().putAll(op.getAttrs());
            if (op.getLamport() != null) el.setLamport(op.getLamport());
        }
    }

    private void applyBoardUpsert(RoomState state, OpMessage op) {
        String id = op.getElementId() != null ? op.getElementId() : UUID.randomUUID().toString();
        BoardElement el = state.getBoard().get(id);
        long lamport = op.getLamport() == null ? 0 : op.getLamport();
        if (el == null) {
            el = new BoardElement();
            el.setId(id);
            el.setType(op.getValue() != null ? op.getValue() : "rect");
            el.setClientId(op.getClientId());
            el.setX(op.getPosition() != null ? op.getPosition() : 0);
            el.setY(op.getY() != null ? op.getY() : 0);
            el.setWidth(op.getWidth() != null ? op.getWidth() : 140);
            el.setHeight(op.getHeight() != null ? op.getHeight() : 100);
            el.setLamport(lamport);
            if (op.getAttrs() != null) el.getAttrs().putAll(op.getAttrs());
            state.getBoard().put(id, el);
            op.setElementId(id);
            return;
        }
        if (lamport >= el.getLamport()) {
            if (op.getValue() != null) el.setType(op.getValue());
            if (op.getPosition() != null) el.setX(op.getPosition());
            if (op.getY() != null) el.setY(op.getY());
            if (op.getWidth() != null) el.setWidth(op.getWidth());
            if (op.getHeight() != null) el.setHeight(op.getHeight());
            if (op.getAttrs() != null) el.getAttrs().putAll(op.getAttrs());
            if (op.getTombstone() != null) el.setTombstone(op.getTombstone());
            el.setLamport(lamport);
        }
    }

    private void applyBoardDelete(RoomState state, OpMessage op) {
        if (op.getElementId() == null) return;
        BoardElement el = state.getBoard().get(op.getElementId());
        long lamport = op.getLamport() == null ? 0 : op.getLamport();
        if (el == null) {
            el = new BoardElement();
            el.setId(op.getElementId());
            el.setTombstone(true);
            el.setLamport(lamport);
            state.getBoard().put(el.getId(), el);
            return;
        }
        if (lamport >= el.getLamport()) {
            el.setTombstone(true);
            el.setLamport(lamport);
        }
    }

    private void applyPresence(RoomState state, OpMessage op) {
        RoomState.Presence p = state.getPresence().computeIfAbsent(op.getClientId(),
                k -> new RoomState.Presence(op.getClientId(),
                        op.getUserName() != null ? op.getUserName() : "Guest",
                        op.getColor() != null ? op.getColor() : "#3B6BFF",
                        op.getRole() != null ? op.getRole() : "EDITOR"));
        if (op.getUserName() != null) p.userName = op.getUserName();
        if (op.getColor() != null) p.color = op.getColor();
        if (op.getRole() != null) p.role = op.getRole();
        if (op.getCursorX() != null) p.cursorX = op.getCursorX();
        if (op.getCursorY() != null) p.cursorY = op.getCursorY();
        if (op.getSelectionStart() != null) p.selectionStart = op.getSelectionStart();
        if (op.getSelectionEnd() != null) p.selectionEnd = op.getSelectionEnd();
        p.typing = op.getType() == OpType.DOC_INSERT || op.getType() == OpType.DOC_FORMAT;
        p.lastSeen = System.currentTimeMillis();
    }

    private void cleanupPresence(RoomState state) {
        long now = System.currentTimeMillis();
        state.getPresence().entrySet().removeIf(e -> (now - e.getValue().lastSeen) > 30000);
    }

    private double nextDocPosition(RoomState state) {
        double max = 0;
        for (DocElement e : state.getDoc().values()) if (!e.isTombstone()) max = Math.max(max, e.getPosition());
        return max + 1.0;
    }

    private void seedIfEmpty(RoomState state) {
        if (!state.getDoc().isEmpty()) return;
        String seed = "Welcome to NexusSync. Start typing...";
        double pos = 1.0;
        long lamport = state.getLamportClock().incrementAndGet();
        for (int i = 0; i < seed.length(); i++) {
            String id = "seed-" + i;
            state.getDoc().put(id, new DocElement(id, String.valueOf(seed.charAt(i)), pos, lamport, "system"));
            pos += 1.0;
        }
        BoardElement note = new BoardElement();
        note.setId("seed-note-1");
        note.setType("sticky");
        note.setX(120); note.setY(120); note.setWidth(220); note.setHeight(160);
        note.setLamport(lamport);
        note.setClientId("system");
        note.getAttrs().put("text", "Welcome! Drag me around.");
        note.getAttrs().put("color", "#FEF3C7");
        state.getBoard().put(note.getId(), note);
    }

    private void enforceRateLimit(String clientId) {
        long now = System.currentTimeMillis();
        RateWindow w = rate.computeIfAbsent(clientId, k -> new RateWindow());
        synchronized (w) {
            if (now - w.windowStart > 1000) { w.windowStart = now; w.count = 0; }
            w.count++;
            if (w.count > rateLimitPerSecond) throw new IllegalArgumentException("Rate limit exceeded");
        }
    }

    private void sanitize(OpMessage op) {
        if (op.getValue() != null && op.getValue().length() > 5000) {
            op.setValue(op.getValue().substring(0, 5000));
        }
        if (op.getUserName() != null && op.getUserName().length() > 60) {
            op.setUserName(op.getUserName().substring(0, 60));
        }
    }

    @Scheduled(fixedDelayString = "${app.snapshot.interval-ms:30000}")
    public void persistSnapshots() {
        for (RoomState state : rooms.values()) {
            try {
                RoomSnapshot snap = snapshot(state.getRoomId());
                String json = mapper.writeValueAsString(snap);
                RoomSnapshotEntity entity = snapshots.findById(state.getRoomId()).orElse(new RoomSnapshotEntity());
                entity.setRoomId(state.getRoomId());
                entity.setPayload(json);
                entity.setUpdatedAt(Instant.now());
                snapshots.save(entity);
            } catch (Exception e) {
                log.warn("Snapshot failed for {}: {}", state.getRoomId(), e.getMessage());
            }
        }
    }

    @Scheduled(fixedDelay = 10000)
    public void cleanupStalePresence() {
        for (RoomState state : rooms.values()) cleanupPresence(state);
    }

    private RoomState fromSnapshotJson(String roomId, String json) throws JsonProcessingException {
        if (json == null || json.isBlank()) return null;
        RoomSnapshot snap = mapper.readValue(json, RoomSnapshot.class);
        RoomState state = new RoomState(roomId);
        if (snap.getDocument() != null) for (DocElement e : snap.getDocument()) state.getDoc().put(e.getId(), e);
        if (snap.getBoard() != null) for (BoardElement e : snap.getBoard()) state.getBoard().put(e.getId(), e);
        state.getLamportClock().set(snap.getLamport());
        return state;
    }

    private static String resolveNodeId() {
        try { return InetAddress.getLocalHost().getHostName() + "-" + UUID.randomUUID().toString().substring(0, 4); }
        catch (Exception e) { return "node-" + UUID.randomUUID().toString().substring(0, 4); }
    }

    private static class RateWindow { long windowStart = System.currentTimeMillis(); int count = 0; }
}
