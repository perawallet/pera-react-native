/*
 Copyright 2022-2026 Pera Wallet, LDA
 Licensed under the Apache License, Version 2.0 (the "License");
 you may not use this file except in compliance with the License.
 You may obtain a copy of the License at http://www.apache.org/licenses/LICENSE-2.0
 Unless required by applicable law or agreed to in writing, software
 distributed under the License is distributed on an "AS IS" BASIS,
 WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 See the License for the specific language governing permissions and
 limitations under the License
 */

// node tools/release/submit-chrome-web-store.mjs <X.Y.Z> [zip|crx]
//
// Submits one stable version of the extension to Chrome Web Store review, to go
// live as soon as it is approved. Run it from a checkout of the version's tag.
//
// Without a package it only asks the store whether that version still has to be
// submitted, and prints "true" or "false" on stdout; the reason goes to stderr.
// With the package built from the tag it uploads it and submits it.
//
// The API never says which version the draft holds: fetchStatus covers only the
// live revision and the submitted one. Each rc replaces the draft, so submitting
// "the draft" could ship an unreleased version. This uploads its own package
// first, then checks the version the store took into review and cancels the
// submission when it is another one.
//
// Env:
//   CWS_*    see chrome-web-store-client.mjs
//   DRY_RUN  when "1": check inputs, send nothing to the store

import { execFileSync, spawnSync } from 'node:child_process'
import { readFile } from 'node:fs/promises'

import { openStoreItem } from './chrome-web-store-client.mjs'

const LIVE_STATES = ['PUBLISHED', 'PUBLISHED_TO_TESTERS']
const CLOSED_STATES = ['REJECTED', 'CANCELLED']

const versionsOf = revision =>
    (revision?.distributionChannels ?? [])
        .map(({ crxVersion }) => crxVersion)
        .filter(Boolean)

// An unknown state counts as in review, so a new one stops the job instead of
// letting it submit over something.
const isInReview = revision =>
    revision !== undefined &&
    ![...LIVE_STATES, ...CLOSED_STATES].includes(revision.state)

const isNewer = (crxVersion, version) => {
    const [a, b] = [crxVersion, version].map(v => v.split('.').map(Number))
    const index = [0, 1, 2].find(i => a[i] !== b[i])
    return index !== undefined && a[index] > b[index]
}

/** Returns why nothing has to be submitted, or undefined to go ahead. */
const reasonToSkip = (status, version) => {
    if (status.takenDown) {
        throw new Error(
            'the store has taken the item down; see the Developer Dashboard',
        )
    }
    const isVersion = crxVersion => crxVersion.startsWith(`${version}.`)
    const live = versionsOf(status.publishedItemRevisionStatus)
    const submission = status.submittedItemRevisionStatus
    const submitted = versionsOf(submission)

    const liveMatch = live.find(isVersion)
    if (liveMatch) return `${liveMatch} is already live`
    const newerLive = live.find(crxVersion => isNewer(crxVersion, version))
    if (newerLive) {
        throw new Error(`the store is already past ${version}, on ${newerLive}`)
    }

    const submittedMatch = submitted.find(isVersion)
    if (isInReview(submission)) {
        if (!submittedMatch) {
            throw new Error(
                `the store already has ${submitted.join(', ') || 'an unnamed version'} submitted (${submission.state}); wait for it or cancel it in the Developer Dashboard`,
            )
        }
        return submission.state === 'STAGED'
            ? `${submittedMatch} is approved and waits for Publish in the Developer Dashboard`
            : `${submittedMatch} is already submitted (${submission.state})`
    }
    // The same commit would be rejected again, and a fix to the listing is made
    // and resubmitted in the dashboard.
    if (submission?.state === 'REJECTED' && submittedMatch) {
        throw new Error(
            `the store rejected ${submittedMatch}; fix what its email names, then resubmit in the Developer Dashboard or cut a new version`,
        )
    }
    return undefined
}

const git = (...args) => {
    try {
        return execFileSync('git', args, {
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'ignore'],
        }).trim()
    } catch {
        throw new Error(`git ${args[0]} failed`)
    }
}

// Asked of origin, so a tag that exists only in this checkout doesn't count.
const assertOnStableTag = version => {
    const ref = `refs/tags/v${version}`
    const shas = Object.fromEntries(
        git('ls-remote', 'origin', ref, `${ref}^{}`)
            .split('\n')
            .filter(Boolean)
            .map(line => line.split('\t').reverse()),
    )
    // The peeled line is the commit of an annotated tag; a lightweight tag has none.
    const tagged = shas[`${ref}^{}`] ?? shas[ref]
    if (!tagged) throw new Error(`origin has no tag v${version}`)
    const head = git('rev-parse', 'HEAD')
    if (head !== tagged) {
        throw new Error(
            `this checkout is ${head.slice(0, 9)}, but v${version} is ${tagged.slice(0, 9)}`,
        )
    }
}

const readManifest = packagePath => {
    // unzip exits 1 for a CRX, whose signature sits in front of the zip, and
    // still prints the file.
    const { error, stdout } = spawnSync(
        'unzip',
        ['-p', packagePath, 'manifest.json'],
        { encoding: 'utf8' },
    )
    if (error) throw new Error(`cannot run unzip (${error.code})`)
    try {
        return JSON.parse(stdout)
    } catch {
        throw new Error(`cannot read manifest.json from ${packagePath}`)
    }
}

const readPackageVersion = (packagePath, version) => {
    const { version: packageVersion, description } = readManifest(packagePath)
    const [major, minor, patch, build, ...rest] =
        String(packageVersion).split('.')
    if (
        [major, minor, patch].join('.') !== version ||
        !build ||
        rest.length > 0
    ) {
        throw new Error(
            `the package is version ${packageVersion}, not a build of ${version}`,
        )
    }
    if (/\((staging|development) build\)$/.test(description)) {
        throw new Error('the package is not a production build')
    }
    return packageVersion
}

const cancelWrongSubmission = async (store, submitted, packageVersion) => {
    const mistake = `the store took ${submitted.join(', ')} into review instead of ${packageVersion}`
    await store.cancelSubmission().catch(error => {
        throw new Error(
            `${mistake}, and it goes live once approved: cancel it in the Developer Dashboard now (${error.message})`,
        )
    })
    throw new Error(`${mistake}, so the submission was cancelled`)
}

const confirmSubmission = async (store, packageVersion) => {
    let lastState
    const outcome = await store
        .pollStatus(status => {
            const submission = status.submittedItemRevisionStatus
            const submitted = versionsOf(submission)
            lastState = submission?.state
            if (
                versionsOf(status.publishedItemRevisionStatus).includes(
                    packageVersion,
                )
            ) {
                return { state: 'PUBLISHED' }
            }
            // The status can lag and still show an earlier, closed submission.
            if (!isInReview(submission) || submitted.length === 0) {
                return undefined
            }
            return submitted.includes(packageVersion)
                ? { state: submission.state }
                : { wrongVersions: submitted }
        })
        .catch(error => {
            throw new Error(
                `submitted ${packageVersion}, but could not check it: ${error.message}; look in the Developer Dashboard`,
            )
        })
    if (outcome?.wrongVersions) {
        await cancelWrongSubmission(
            store,
            outcome.wrongVersions,
            packageVersion,
        )
    }
    if (!outcome) {
        throw new Error(
            `submitted ${packageVersion}, but the store does not show it in review (${lastState ?? 'no submission'}); look in the Developer Dashboard`,
        )
    }
    return outcome.state
}

const check = async (store, version) => {
    if (process.env.DRY_RUN === '1') {
        console.error('DRY_RUN: the store was not asked')
        return true
    }
    const reason = reasonToSkip(await store.fetchStatus(), version)
    console.error(
        reason
            ? `Nothing to submit: ${reason}.`
            : `${version} has to be submitted.`,
    )
    return reason === undefined
}

const submit = async (store, version, packagePath) => {
    const packageVersion = readPackageVersion(packagePath, version)
    const packageBytes = await readFile(packagePath)
    if (process.env.DRY_RUN === '1') {
        console.log(
            `DRY_RUN: would upload ${packageVersion} (${packageBytes.length} bytes) to the configured item and submit it for review`,
        )
        return
    }

    // Asked again: the build between the two runs takes long enough for someone
    // to submit by hand.
    const reason = reasonToSkip(await store.fetchStatus(), version)
    if (reason) {
        console.log(`Nothing to submit: ${reason}.`)
        return
    }

    const { crxVersion } = await store.uploadPackage(packagePath, packageBytes)
    if (crxVersion !== undefined && crxVersion !== packageVersion) {
        throw new Error(
            `uploaded ${packageVersion}, but the store recorded ${crxVersion}; nothing was submitted`,
        )
    }

    // DEFAULT_PUBLISH goes live on approval; STAGED_PUBLISH would wait for a
    // Publish click that lapses after 30 days.
    const { warningInfo } = await store.publish({
        publishType: 'DEFAULT_PUBLISH',
    })
    for (const { reason: code, description } of warningInfo?.warnings ?? []) {
        console.log(store.scrub(`Store warning ${code}: ${description}`))
    }

    const state = await confirmSubmission(store, packageVersion)
    console.log(
        state === 'PUBLISHED'
            ? `${packageVersion} is live.`
            : `Submitted ${packageVersion} for review (${state}). It goes live once approved.`,
    )
}

const main = async ([version = '', packagePath]) => {
    if (!/^\d+\.\d+\.\d+$/.test(version)) {
        throw new Error(
            `"${version}" is not a stable version (X.Y.Z); run this on a vX.Y.Z tag`,
        )
    }
    const store = openStoreItem()
    assertOnStableTag(version)
    if (packagePath) await submit(store, version, packagePath)
    else console.log(await check(store, version))
}

await main(process.argv.slice(2)).catch(error => {
    console.error(`submit-chrome-web-store: ${error.message}`)
    process.exit(1)
})
