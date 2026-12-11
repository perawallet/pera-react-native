import Foundation

func tryOptional() -> Data? {
    let value = try? read()
    return value
}

func emptyCatch() {
    do { try run() } catch {}
}

func commentOnlyCatch() {
    do { try run() } catch {
        // nothing to do
    }
}

func emptyCatchLet() {
    do { try run() } catch let e {}
}

func returnsNil() -> Data? {
    do { return try read() } catch { return nil }
}

func returnsArray() -> [String] {
    do { return try read() } catch { return [] }
}

func returnsDictionary() -> [String: Int] {
    do { return try read() } catch { return [:] }
}

func markerAbove() -> Data? {
    // allow-swallow: the marker belongs on the reported line
    return try? read()
}

func markerWithoutReason() -> Data? {
    return try? read() // allow-swallow:
}
