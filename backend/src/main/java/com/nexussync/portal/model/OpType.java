package com.nexussync.portal.model;

public enum OpType {
    // document
    DOC_INSERT,
    DOC_DELETE,
    DOC_FORMAT,
    // whiteboard
    WB_ADD,
    WB_UPDATE,
    WB_DELETE,
    // presence
    CURSOR,
    SELECTION,
    LASER,
    PRESENCE_JOIN,
    PRESENCE_LEAVE,
    // sync/control
    SNAPSHOT_REQUEST
}
