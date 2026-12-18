package dev.engender.app.permissions;

import static org.junit.Assert.*;

import java.util.ArrayList;
import java.util.List;

import org.junit.Test;

public class PostNotificationTest {
    @Test public void switchedOffNotificationsAreNeverPosted() {
        assertFalse(PostNotification.allowed(false, 26, true));
        assertFalse(PostNotification.allowed(false, 33, true));
    }

    @Test public void androidThirteenNeedsTheGrant() {
        assertFalse(PostNotification.allowed(true, 33, false));
        assertTrue(PostNotification.allowed(true, 33, true));
    }

    @Test public void olderAndroidHasNoGrantToCheck() {
        assertTrue(PostNotification.allowed(true, 32, false));
    }

    @Test public void aRefusedPostDoesNotReachTheManager() {
        List<String> posted = new ArrayList<>();
        assertFalse(PostNotification.post(false, () -> posted.add("posted")));
        assertEquals(List.of(), posted);
    }

    @Test public void aGrantWithdrawnAfterTheCheckIsNotACrash() {
        assertFalse(PostNotification.post(true, () -> { throw new SecurityException("POST_NOTIFICATIONS revoked"); }));
    }

    @Test public void anAllowedPostIsDelivered() {
        List<String> posted = new ArrayList<>();
        assertTrue(PostNotification.post(true, () -> posted.add("posted")));
        assertEquals(List.of("posted"), posted);
    }

    @Test public void otherFailuresStayVisible() {
        IllegalStateException failure = new IllegalStateException("notification service failed");
        assertSame(failure, assertThrows(IllegalStateException.class,
            () -> PostNotification.post(true, () -> { throw failure; })));
    }
}
