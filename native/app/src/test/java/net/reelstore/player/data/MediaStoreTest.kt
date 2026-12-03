package net.reelstore.player.data

import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class MediaStoreTest {
    private fun root(): File = kotlin.io.path.createTempDirectory("reelstore-test").toFile()

    // A temporary name shorter than 3 characters made every download fail with "Prefix string too short".
    @Test fun aDownloadCanGetItsTemporaryFile() {
        val store = MediaStore(root())
        val temp = store.newTemp()
        assertTrue(temp.exists())
        temp.delete()
    }

    @Test fun commitMovesTheFileIntoPlaceAndPruneKeepsWhatIsWanted() {
        val store = MediaStore(root())
        val a = "a".repeat(64)
        val b = "b".repeat(64)
        for (sha in listOf(a, b)) {
            val temp = store.newTemp()
            temp.writeText("x")
            store.commit(temp, sha)
        }
        assertEquals(setOf(a, b), store.stored())
        assertEquals(1, store.prune(setOf(a)))
        assertEquals(setOf(a), store.stored())
        assertFalse(store.file(b).exists())
    }

    @Test fun sha256OfAKnownString() {
        assertEquals("2c26b46b68ffc68ff99b453c1d30413413422d706483bfa0f98a5e886266e7ae", MediaStore.sha256("foo".byteInputStream()))
    }
}
