package dev.engender.app.backup;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import org.junit.Test;

public class BackupRetentionTest {
    private static final class Document implements BackupRetention.Document {
        final String uri;
        final String name;
        boolean deleted;
        boolean removable = true;
        Document(String uri, String name) { this.uri = uri; this.name = name; }
        public String uri() { return uri; }
        public String name() { return name; }
        public boolean delete() { deleted = removable; return deleted; }
    }

    @Test public void keepsFiveNewestVerifiedBackupsAndPreservesOtherDocuments() {
        List<String> verified = new ArrayList<>();
        List<Document> documents = new ArrayList<>();
        for (int i = 0; i < 8; i++) {
            verified.add("uri-" + i);
            documents.add(new Document("uri-" + i, "auto-backup-" + i + ".ttbackup"));
        }
        Document foreign = new Document("foreign", "auto-backup-0.ttbackup");
        Document manual = new Document("manual", "journal.ttbackup");
        verified.add(manual.uri);
        documents.add(foreign);
        documents.add(manual);

        BackupRetention.prune(verified, documents, (uri) -> true);

        assertEquals(Arrays.asList("uri-3", "uri-4", "uri-5", "uri-6", "uri-7", "manual"), verified);
        for (int i = 0; i < 8; i++) assertEquals(i < 3, documents.get(i).deleted);
        assertFalse(foreign.deleted);
        assertFalse(manual.deleted);
    }

    @Test public void countsBothTheCurrentAndThePreRenameAutoNames() {
        List<String> verified = new ArrayList<>();
        List<Document> documents = new ArrayList<>();
        for (int i = 0; i < 7; i++) {
            verified.add("uri-" + i);
            documents.add(new Document("uri-" + i, (i % 2 == 0 ? "auto-" : "backup-auto-") + i + ".gnd"));
        }
        BackupRetention.prune(verified, documents, (uri) -> true);
        assertEquals(5, verified.size());
        assertTrue(documents.get(0).deleted);
        assertTrue(documents.get(1).deleted);
    }

    @Test public void aFailedDeleteKeepsOwnershipSoTheNextVerifiedBackupCanRetry() {
        List<String> verified = new ArrayList<>();
        List<Document> documents = new ArrayList<>();
        for (int i = 0; i < 6; i++) {
            verified.add("uri-" + i);
            documents.add(new Document("uri-" + i, "auto-backup-" + i + ".ttbackup"));
        }
        documents.get(0).removable = false;
        BackupRetention.prune(verified, documents, (uri) -> true);
        assertEquals(6, verified.size());
        assertFalse(documents.get(0).deleted);

        documents.get(0).removable = true;
        BackupRetention.prune(verified, documents, (uri) -> true);
        assertEquals(5, verified.size());
        assertTrue(documents.get(0).deleted);
    }

    /* Automatic backups made are .ttbackup and still count towards the five kept, so they
       age out instead of piling up. */
    @Test public void prunesAutomaticBackupsUnderEitherExtension() {
        List<String> verified = new ArrayList<>();
        List<Document> documents = new ArrayList<>();
        for (int i = 0; i < 7; i++) {
            verified.add("uri-" + i);
            documents.add(new Document("uri-" + i, "auto-backup-" + i + (i < 4 ? ".ttbackup" : ".gnd")));
        }
        BackupRetention.prune(verified, documents, (uri) -> true);
        assertEquals(Arrays.asList("uri-2", "uri-3", "uri-4", "uri-5", "uri-6"), verified);
        for (int i = 0; i < 7; i++) assertEquals(i < 2, documents.get(i).deleted);
    }

    @Test public void forgetsDocumentsProvedMissing() {
        List<String> verified = new ArrayList<>(Arrays.asList("old-folder"));
        BackupRetention.prune(verified, new ArrayList<Document>(), (uri) -> false);
        assertTrue(verified.isEmpty());
    }
    @Test public void retainsOwnershipWhenAnotherFolderIsPresentOrCannotBeChecked() {
        List<String> verified = new ArrayList<>(Arrays.asList("old-folder", "unavailable"));
        BackupRetention.prune(verified, new ArrayList<Document>(), (uri) -> true);
        assertEquals(Arrays.asList("old-folder", "unavailable"), verified);
    }

}
