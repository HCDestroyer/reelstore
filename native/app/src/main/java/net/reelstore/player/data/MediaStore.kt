package net.reelstore.player.data

import java.io.File
import java.io.InputStream
import java.security.MessageDigest

/**
 * Downloaded files, addressed by their sha256: the same file is never stored twice. A file is written to a temporary name and
 * renamed when complete, so a crash never leaves a partial file that looks valid.
 */
class MediaStore(private val root: File) {
    private val dir = File(root, "media").apply { mkdirs() }
    private val tmp = File(root, "tmp").apply { mkdirs() }

    init {
        tmp.listFiles()?.forEach { it.delete() } // leftovers of an interrupted download
    }

    fun file(sha256: String): File = File(dir, sha256)

    fun stored(): Set<String> = dir.listFiles()?.filter { it.isFile && isHash(it.name) }?.map { it.name }?.toSet() ?: emptySet()

    fun newTemp(): File = File.createTempFile("download-", ".part", tmp) // createTempFile needs a prefix of at least 3 characters

    /** Moves a finished temporary file into place. */
    fun commit(temp: File, sha256: String) {
        val target = file(sha256)
        if (!temp.renameTo(target)) {
            temp.delete()
            throw java.io.IOException("could not store $sha256")
        }
    }

    /** Deletes everything not in `keep`. Called only after the new content is in place. */
    fun prune(keep: Set<String>): Int {
        var removed = 0
        dir.listFiles()?.forEach { if (it.name !in keep && it.delete()) removed++ }
        return removed
    }

    fun clear(): Int = prune(emptySet())

    fun totalBytes(): Long = dir.listFiles()?.sumOf { it.length() } ?: 0

    companion object {
        private val HASH = Regex("^[0-9a-f]{64}$")
        fun isHash(name: String) = HASH.matches(name)

        fun sha256(stream: InputStream): String {
            val digest = MessageDigest.getInstance("SHA-256")
            val buffer = ByteArray(64 * 1024)
            while (true) {
                val n = stream.read(buffer)
                if (n < 0) break
                digest.update(buffer, 0, n)
            }
            return digest.digest().joinToString("") { "%02x".format(it) }
        }
    }
}
