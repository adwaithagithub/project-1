package com.nexussync.portal.store;

import jakarta.persistence.*;
import java.time.Instant;

@Entity
@Table(name = "room_snapshots")
public class RoomSnapshotEntity {
    @Id
    private String roomId;

    @Lob
    @Column(columnDefinition = "CLOB")
    private String payload;

    private Instant updatedAt;

    public String getRoomId() { return roomId; }
    public void setRoomId(String roomId) { this.roomId = roomId; }
    public String getPayload() { return payload; }
    public void setPayload(String payload) { this.payload = payload; }
    public Instant getUpdatedAt() { return updatedAt; }
    public void setUpdatedAt(Instant updatedAt) { this.updatedAt = updatedAt; }
}
