import Foundation

func marked() -> Data? {
    return try? read() // allow-swallow: an unreadable banner list reads as none
}

func inLineComment() {
    // try? read() is only mentioned here
}

func inBlockComment() {
    /* try? read() */
}

func inString() -> String {
    return "try? read()"
}

func inTripleString() -> String {
    return """
    let x = try? read()
    do { } catch { return nil }
    """
}

func inRawString() -> String {
    return #"try? "quoted" read()"#
}

func typedCatch() -> Data? {
    do { return try read() } catch let e as DecodingError { return nil }
}

func failedResult() -> Read {
    do { return .read(try read()) } catch { return .failed(.corrupt) }
}

func markedCatch() {
    do { try run() } catch {} // allow-swallow: closing a handle that is discarded next
}
