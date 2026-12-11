package com.nexussync.portal.model;

import java.util.Collection;
import java.util.List;

/** Full room state returned to new joiners for hydration. */
public class RoomSnapshot {
    private String roomId;
    private String name;
    private List<DocElement> document;
    private Collection<BoardElement> board;
    private Collection<RoomState.Presence> presence;
    private long lamport;
    private long updatedAt;
    private String serverNode;

    public RoomSnapshot() {}
    public RoomSnapshot(String roomId, String name, List<DocElement> document, Collection<BoardElement> board,
                        Collection<RoomState.Presence> presence, long lamport, long updatedAt, String serverNode) {
        this.roomId = roomId; this.name = name; this.document = document; this.board = board;
        this.presence = presence; this.lamport = lamport; this.updatedAt = updatedAt; this.serverNode = serverNode;
    }
    public String getRoomId() { return roomId; }
    public void setRoomId(String roomId) { this.roomId = roomId; }
    public String getName() { return name; }
    public void setName(String name) { this.name = name; }
    public List<DocElement> getDocument() { return document; }
    public void setDocument(List<DocElement> document) { this.document = document; }
    public Collection<BoardElement> getBoard() { return board; }
    public void setBoard(Collection<BoardElement> board) { this.board = board; }
    public Collection<RoomState.Presence> getPresence() { return presence; }
    public void setPresence(Collection<RoomState.Presence> presence) { this.presence = presence; }
    public long getLamport() { return lamport; }
    public void setLamport(long lamport) { this.lamport = lamport; }
    public long getUpdatedAt() { return updatedAt; }
    public void setUpdatedAt(long updatedAt) { this.updatedAt = updatedAt; }
    public String getServerNode() { return serverNode; }
    public void setServerNode(String serverNode) { this.serverNode = serverNode; }
}
