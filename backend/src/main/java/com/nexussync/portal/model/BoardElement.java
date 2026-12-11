package com.nexussync.portal.model;

import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/** A whiteboard element (shape, sticky, stroke). LWW per field by lamport. */
public class BoardElement {
    private String id;
    private String type; // rect, ellipse, sticky, pen, arrow, text
    private double x;
    private double y;
    private double width;
    private double height;
    private boolean tombstone;
    private long lamport;
    private String clientId;
    private Map<String, Object> attrs = new ConcurrentHashMap<>();

    public BoardElement() {}
    public String getId() { return id; }
    public void setId(String id) { this.id = id; }
    public String getType() { return type; }
    public void setType(String type) { this.type = type; }
    public double getX() { return x; }
    public void setX(double x) { this.x = x; }
    public double getY() { return y; }
    public void setY(double y) { this.y = y; }
    public double getWidth() { return width; }
    public void setWidth(double width) { this.width = width; }
    public double getHeight() { return height; }
    public void setHeight(double height) { this.height = height; }
    public boolean isTombstone() { return tombstone; }
    public void setTombstone(boolean tombstone) { this.tombstone = tombstone; }
    public long getLamport() { return lamport; }
    public void setLamport(long lamport) { this.lamport = lamport; }
    public String getClientId() { return clientId; }
    public void setClientId(String clientId) { this.clientId = clientId; }
    public Map<String, Object> getAttrs() { return attrs; }
    public void setAttrs(Map<String, Object> attrs) { this.attrs = attrs; }
}
