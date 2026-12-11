package com.nexussync.portal.controller;

import com.nexussync.portal.model.OpMessage;
import com.nexussync.portal.model.RoomSnapshot;
import com.nexussync.portal.security.JwtService;
import com.nexussync.portal.service.RoomService;
import jakarta.validation.Valid;
import org.springframework.http.ResponseEntity;
import org.springframework.messaging.handler.annotation.DestinationVariable;
import org.springframework.messaging.handler.annotation.MessageMapping;
import org.springframework.web.bind.annotation.*;

import java.util.Map;

@RestController
@RequestMapping("/api")
@CrossOrigin(origins = {"http://localhost:4200", "http://127.0.0.1:4200"})
public class RoomController {

    private final RoomService rooms;
    private final JwtService jwt;

    public RoomController(RoomService rooms, JwtService jwt) {
        this.rooms = rooms;
        this.jwt = jwt;
    }

    /** Initial state hydration for a joining client. */
    @GetMapping("/doc/{roomId}/sync")
    public RoomSnapshot sync(@PathVariable String roomId) {
        return rooms.snapshot(roomId);
    }

    /** Time-travel: append-only mutating op history for this room. */
    @GetMapping("/doc/{roomId}/history")
    public java.util.List<OpMessage> history(@PathVariable String roomId) {
        return rooms.history(roomId);
    }

    /** Room info / shareable link metadata. */
    @GetMapping("/rooms/{roomId}")
    public RoomSnapshot room(@PathVariable String roomId) {
        return rooms.snapshot(roomId);
    }

    /** Issue a demo JWT for a room (used by WS handshake / permissions). */
    @PostMapping("/rooms/{roomId}/token")
    public Map<String, String> token(@PathVariable String roomId,
                                     @RequestParam(defaultValue = "Guest") String name,
                                     @RequestParam(defaultValue = "EDITOR") String role) {
        String safeRole = "VIEWER".equalsIgnoreCase(role) ? "VIEWER" : "EDITOR";
        String token = jwt.issue(name, roomId, safeRole);
        return Map.of("token", token, "role", safeRole, "roomId", roomId, "name", name);
    }

    /** Receive CRDT op / presence message and broadcast to room. */
    @MessageMapping("/room/{roomId}/op")
    public void op(@DestinationVariable String roomId, @Valid OpMessage message) {
        message.setRoomId(roomId);
        // viewer guard
        if ("VIEWER".equalsIgnoreCase(message.getRole()) && isMutating(message)) {
            return; // silently ignore mutating ops from viewers
        }
        rooms.handleIncoming(message);
    }

    @GetMapping("/health")
    public ResponseEntity<Map<String, Object>> health() {
        return ResponseEntity.ok(Map.of("status", "ok", "node", rooms.getNodeId()));
    }

    private boolean isMutating(OpMessage m) {
        return switch (m.getType()) {
            case DOC_INSERT, DOC_DELETE, DOC_FORMAT, WB_ADD, WB_UPDATE, WB_DELETE -> true;
            default -> false;
        };
    }
}
