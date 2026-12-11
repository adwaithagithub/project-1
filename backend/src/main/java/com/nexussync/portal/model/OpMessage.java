package com.nexussync.portal.model;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import java.util.Map;

/**
 * A single CRDT operation or presence message sent over WebSocket.
 */
public class OpMessage {
    @NotBlank
    private String roomId;
    @NotBlank
    private String clientId;
    private String userName;
    private String color;
    @NotNull
    private OpType type;

    // Document CRDT fields
    private String elementId;      // unique id for char/element (tombstone key)
    private String value;          // char or text payload
    private Double position;       // fractional index (sequence CRDT) / x
    private Double y;              // y for whiteboard/cursor
    private Double width;
    private Double height;
    private Boolean tombstone;     // deletion marker
    private Long lamport;          // Lamport timestamp
    private Map<String, Object> attrs; // formatting / shape props

    // Presence/selection
    private Double cursorX;
    private Double cursorY;
    private Integer selectionStart;
    private Integer selectionEnd;

    // Meta / telemetry
    private Long sentAt;
    private Long serverTimestamp; // set by receiving server (telemetry)
    private String serverNode;
    private String role; // EDITOR/VIEWER

    public OpMessage() {}

    public String getRoomId() { return roomId; }
    public void setRoomId(String roomId) { this.roomId = roomId; }
    public String getClientId() { return clientId; }
    public void setClientId(String clientId) { this.clientId = clientId; }
    public String getUserName() { return userName; }
    public void setUserName(String userName) { this.userName = userName; }
    public String getColor() { return color; }
    public void setColor(String color) { this.color = color; }
    public OpType getType() { return type; }
    public void setType(OpType type) { this.type = type; }
    public String getElementId() { return elementId; }
    public void setElementId(String elementId) { this.elementId = elementId; }
    public String getValue() { return value; }
    public void setValue(String value) { this.value = value; }
    public Double getPosition() { return position; }
    public void setPosition(Double position) { this.position = position; }
    public Double getY() { return y; }
    public void setY(Double y) { this.y = y; }
    public Double getWidth() { return width; }
    public void setWidth(Double width) { this.width = width; }
    public Double getHeight() { return height; }
    public void setHeight(Double height) { this.height = height; }
    public Boolean getTombstone() { return tombstone; }
    public void setTombstone(Boolean tombstone) { this.tombstone = tombstone; }
    public Long getLamport() { return lamport; }
    public void setLamport(Long lamport) { this.lamport = lamport; }
    public Map<String, Object> getAttrs() { return attrs; }
    public void setAttrs(Map<String, Object> attrs) { this.attrs = attrs; }
    public Double getCursorX() { return cursorX; }
    public void setCursorX(Double cursorX) { this.cursorX = cursorX; }
    public Double getCursorY() { return cursorY; }
    public void setCursorY(Double cursorY) { this.cursorY = cursorY; }
    public Integer getSelectionStart() { return selectionStart; }
    public void setSelectionStart(Integer selectionStart) { this.selectionStart = selectionStart; }
    public Integer getSelectionEnd() { return selectionEnd; }
    public void setSelectionEnd(Integer selectionEnd) { this.selectionEnd = selectionEnd; }
    public Long getSentAt() { return sentAt; }
    public void setSentAt(Long sentAt) { this.sentAt = sentAt; }
    public Long getServerTimestamp() { return serverTimestamp; }
    public void setServerTimestamp(Long serverTimestamp) { this.serverTimestamp = serverTimestamp; }
    public String getServerNode() { return serverNode; }
    public void setServerNode(String serverNode) { this.serverNode = serverNode; }
    public String getRole() { return role; }
    public void setRole(String role) { this.role = role; }
}
