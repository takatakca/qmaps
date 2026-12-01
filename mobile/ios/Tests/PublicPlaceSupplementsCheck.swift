import Foundation

@main
struct PublicPlaceSupplementsCheck {
    enum FixtureError: Error { case offline }

    @MainActor static func main() async {
        let viewer = PublicPlaceViewer(token: "fixture-a", revision: 1)
        let sameBearerNewViewer = PublicPlaceViewer(token: viewer.token, revision: 2)
        var current = viewer
        var stories = PublicPlaceSupplement<[String]>.idle
        var availability = PublicPlaceSupplement<Bool>.idle
        var newsReads = 0
        var settingsReads = 0
        var finishNews: CheckedContinuation<[String], Error>?

        let initial = Task {
            await loadPublicPlaceSupplements(
                news: {
                    await readPublicPlaceSupplement(viewer: viewer, currentViewer: { current }, read: {
                        newsReads += 1
                        return try await withCheckedThrowingContinuation { finishNews = $0 }
                    }, record: { stories = $0 })
                },
                availability: {
                    await readPublicPlaceSupplement(viewer: viewer, currentViewer: { current }, read: {
                        settingsReads += 1
                        return true
                    }, record: { availability = $0 })
                }
            )
        }
        for _ in 0..<2_000 {
            if finishNews != nil && availability.value == true { break }
            await Task.yield()
        }
        let settingsReadyWhileNewsBlocked = availability.value == true
        guard let finishNews else { preconditionFailure("Initial news request was never started") }
        finishNews.resume(throwing: FixtureError.offline)
        await initial.value
        precondition(settingsReadyWhileNewsBlocked, "The available waitlist must not wait on news")
        precondition(availability.value == true && stories.isUnavailable && newsReads == 1 && settingsReads == 1)

        await readPublicPlaceSupplement(viewer: viewer, currentViewer: { current }, read: {
            newsReads += 1
            return [] as [String]
        }, record: { stories = $0 })
        precondition(stories.value == [] && availability.value == true)
        precondition(newsReads == 2 && settingsReads == 1, "News retry must read only news")

        await loadPublicPlaceSupplements(
            news: {
                await readPublicPlaceSupplement(viewer: viewer, currentViewer: { current }, read: {
                    newsReads += 1
                    return ["Actualité"]
                }, record: { stories = $0 })
            },
            availability: {
                await readPublicPlaceSupplement(viewer: viewer, currentViewer: { current }, read: {
                    settingsReads += 1
                    throw FixtureError.offline
                }, record: { availability = $0 })
            }
        )
        precondition(stories.value == ["Actualité"] && availability.isUnavailable)
        await readPublicPlaceSupplement(viewer: viewer, currentViewer: { current }, read: {
            settingsReads += 1
            return false
        }, record: { availability = $0 })
        precondition(availability.value == false && stories.value == ["Actualité"])
        precondition(newsReads == 3 && settingsReads == 3, "Availability retry must read only availability")

        var staleResultCount = 0
        await readPublicPlaceSupplement(viewer: viewer, currentViewer: { current }, read: {
            current = sameBearerNewViewer
            return true
        }, record: { state in if !state.isLoading { staleResultCount += 1 } })
        await readPublicPlaceSupplement(viewer: viewer, currentViewer: { current }, read: {
            staleResultCount += 1
            return true
        }, record: { (_: PublicPlaceSupplement<Bool>) in staleResultCount += 1 })
        precondition(staleResultCount == 0 && availability.value == false)
        print("iOS detail extras concurrent, failure-isolated, read-only retries and viewer generation verified")
    }
}
