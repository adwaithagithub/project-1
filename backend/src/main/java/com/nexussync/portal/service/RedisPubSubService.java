package com.nexussync.portal.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.nexussync.portal.model.OpMessage;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.data.redis.connection.Message;
import org.springframework.data.redis.connection.MessageListener;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.listener.ChannelTopic;
import org.springframework.data.redis.listener.RedisMessageListenerContainer;
import org.springframework.stereotype.Service;

import jakarta.annotation.PostConstruct;
import java.util.function.Consumer;

@Service
public class RedisPubSubService implements MessageListener {
    private static final Logger log = LoggerFactory.getLogger(RedisPubSubService.class);
    private static final String CHANNEL = "nexussync:ops";

    private final ObjectMapper mapper;
    private final StringRedisTemplate redis;
    private final RedisMessageListenerContainer container;
    private final boolean enabled;
    private Consumer<OpMessage> listener;

    public RedisPubSubService(ObjectMapper mapper,
                              @org.springframework.beans.factory.annotation.Autowired(required = false) StringRedisTemplate redis,
                              @org.springframework.beans.factory.annotation.Autowired(required = false) RedisMessageListenerContainer container,
                              @Value("${app.redis.enabled:false}") boolean enabled) {
        this.mapper = mapper;
        this.redis = redis;
        this.container = container;
        this.enabled = enabled && redis != null && container != null;
    }

    @PostConstruct
    public void init() {
        if (enabled) {
            container.addMessageListener(this, new ChannelTopic(CHANNEL));
            log.info("Redis Pub/Sub enabled on channel {}", CHANNEL);
        } else {
            log.info("Redis Pub/Sub disabled - running in single-node in-memory mode");
        }
    }

    public void setListener(Consumer<OpMessage> listener) {
        this.listener = listener;
    }

    public void publish(OpMessage op) {
        if (!enabled) return;
        try {
            redis.convertAndSend(CHANNEL, mapper.writeValueAsString(op));
        } catch (Exception e) {
            log.warn("Redis publish failed: {}", e.getMessage());
        }
    }

    @Override
    public void onMessage(Message message, byte[] pattern) {
        if (listener == null) return;
        try {
            OpMessage op = mapper.readValue(message.getBody(), OpMessage.class);
            listener.accept(op);
        } catch (Exception e) {
            log.warn("Redis message parse failed: {}", e.getMessage());
        }
    }
}
