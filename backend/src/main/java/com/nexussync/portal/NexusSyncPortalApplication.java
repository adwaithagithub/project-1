package com.nexussync.portal;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.scheduling.annotation.EnableScheduling;

@SpringBootApplication
@EnableScheduling
public class NexusSyncPortalApplication {
    public static void main(String[] args) {
        SpringApplication.run(NexusSyncPortalApplication.class, args);
    }
}
