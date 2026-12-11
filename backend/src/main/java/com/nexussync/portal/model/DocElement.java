package com.nexussync.portal.model;

import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/** A single character/element in the sequence CRDT. */
public class DocElement {
    private String id;
    private String value;
    private double position; // fractional index
    private boolean tombstone;
    private long lamport;
    private String clientId;
    private Map<String, Object> attrs = new ConcurrentHashMap<>();

    public DocElement() {}
    public DocElement(String id, String value, double position, long lamport, String clientId) {
        this.id = id; this.value = value; this.position = position; this.lamport = lamport; this.clientId = clientId;
    }
    public String getId() { return id; }
    public void setId(String id) { this.id = id; }
    public String getValue() { return value; }
    public void setValue(String value) { this.value = value; }
    public double getPosition() { return position; }
    public void setPosition(double position) { this.position = position; }
    public boolean isTombstone() { return tombstone; }
    public void setTombstone(boolean tombstone) { this.tombstone = tombstone; }
    public long getLamport() { return lamport; }
    public void setLamport(long lamport) { this.lamport = lamport; }
    public String getClientId() { return clientId; }
    public void setClientId(String clientId) { this.clientId = clientId; }
    public Map<String, Object> getAttrs() { return attrs; }
    public void setAttrs(Map<String, Object> attrs) { this.attrs = attrs; }
}
