// swift-tools-version:5.9
// Runs the watch's Foundation-only code under `swift test`, with no simulator: Sources/WatchCore symlinks the shipped files.
import PackageDescription

let package = Package(
    name: "WatchCore",
    platforms: [.macOS(.v14)],
    targets: [
        .target(name: "WatchCore"),
        .testTarget(name: "WatchCoreTests", dependencies: ["WatchCore"]),
    ]
)
